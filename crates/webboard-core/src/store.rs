use std::collections::hash_map::Entry;
use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::error::{CommandError, Result};
use crate::fsutil;

pub const SEGMENT_MAX_BYTES: u64 = 4 << 20;

const SNAPSHOT: &str = "snapshot.bin";
const SNAPSHOT_TMP: &str = "snapshot.bin.tmp";
const LOCK: &str = "lock";
const LOCK_WAIT: Duration = Duration::from_millis(500);
const LOCK_RETRY: Duration = Duration::from_millis(10);
const MAGIC: &[u8; 4] = b"WBS1";
const SNAPSHOT_HEADER: usize = 12;
const SEAL: &[u8; 8] = b"WBSCRC32";
const SEALED: &str = "sealed-";
const HEADER: usize = 12;
const TRAILER: usize = 4;
const PLAN_LIST_LOCKED: &str =
    "The plan list is open in another WebBoard process; close it there first.";
const PLAN_LOCKED: &str = "This plan is open in another WebBoard process; close it there first.";
const NOT_A_PLAN: &str = "Only a plan can be deleted; the plan lists stay.";

#[derive(Debug, Clone, PartialEq)]
pub struct Loaded {
    pub torn: bool,
    pub snapshot: Vec<u8>,
    pub snapshot_seq: u64,
    pub records: Vec<(u64, Vec<u8>)>,
    pub last_seq: u64,
}

impl Loaded {
    pub fn encode(&self) -> Vec<u8> {
        let entries: Vec<&[u8]> = std::iter::once(self.snapshot.as_slice())
            .chain(self.records.iter().map(|(_, bytes)| bytes.as_slice()))
            .collect();
        let size = 13 + entries.iter().map(|e| 4 + e.len()).sum::<usize>();
        let mut out = Vec::with_capacity(size);
        out.push(u8::from(self.torn));
        out.extend_from_slice(&self.last_seq.to_le_bytes());
        out.extend_from_slice(&le_u32(entries.len()).to_le_bytes());
        entries.iter().for_each(|e| {
            out.extend_from_slice(&le_u32(e.len()).to_le_bytes());
            out.extend_from_slice(e);
        });
        out
    }
}

fn le_u32(n: usize) -> u32 {
    u32::try_from(n).expect("store lengths and counts are checked to fit in u32 when written")
}

#[derive(Debug)]
struct Segment {
    first: u64,
    path: PathBuf,
}

#[derive(Debug)]
struct OpenSegment {
    file: File,
    len: u64,
}

#[derive(Debug)]
struct State {
    snapshot_seq: u64,
    last_seq: u64,
    last_record: Option<Vec<u8>>,
    segments: Vec<Segment>,
    open: Option<OpenSegment>,
}

#[derive(Debug)]
pub struct DocStore {
    dir: PathBuf,
    segment_max: u64,
    _lock: File,
    state: Option<State>,
    torn_unreported: bool,
    #[cfg(test)]
    fail_next_append: bool,
}

fn is_plan_list(id: &str) -> bool {
    id == "local" || id.starts_with("ix-")
}

pub(crate) fn locked_error(id: &str) -> CommandError {
    let message = if is_plan_list(id) {
        PLAN_LIST_LOCKED
    } else {
        PLAN_LOCKED
    };
    CommandError::new("store.locked", message)
}

fn io_error(what: &str, path: &Path, e: io::Error) -> CommandError {
    CommandError::new("store.io", format!("{what} {}: {e}", path.display()))
}

fn corrupt(path: &Path, detail: &str) -> CommandError {
    CommandError::new("store.corrupt", format!("{}: {detail}", path.display()))
}

fn too_large(what: &str, len: usize) -> CommandError {
    CommandError::new(
        "store.io",
        format!("{what} of {len} bytes is too large to store"),
    )
}

fn sync_dir(dir: &Path) -> Result<()> {
    fsutil::sync_dir(dir).map_err(|e| io_error("Could not sync the directory", dir, e))
}

fn doc_id(dir: &Path) -> String {
    dir.file_name().map_or_else(
        || dir.display().to_string(),
        |n| n.to_string_lossy().into_owned(),
    )
}

fn encode_record(seq: u64, bytes: &[u8], len: u32) -> Vec<u8> {
    let mut record = Vec::with_capacity(HEADER + bytes.len() + TRAILER);
    record.extend_from_slice(&seq.to_le_bytes());
    record.extend_from_slice(&len.to_le_bytes());
    record.extend_from_slice(bytes);
    let crc = crc32fast::hash(&record);
    record.extend_from_slice(&crc.to_le_bytes());
    record
}

enum Parsed<'a> {
    Record {
        seq: u64,
        payload: &'a [u8],
        size: usize,
    },
    Short,
    BadCrc,
}

fn parse_record(rest: &[u8]) -> Parsed<'_> {
    if rest.len() < HEADER {
        return Parsed::Short;
    }
    let seq = u64::from_le_bytes(rest[..8].try_into().expect("8-byte slice"));
    let len = u32::from_le_bytes(rest[8..HEADER].try_into().expect("4-byte slice")) as usize;
    let size = HEADER + len + TRAILER;
    if rest.len() < size {
        return Parsed::Short;
    }
    let stored = u32::from_le_bytes(rest[HEADER + len..size].try_into().expect("4-byte slice"));
    if crc32fast::hash(&rest[..HEADER + len]) != stored {
        return Parsed::BadCrc;
    }
    Parsed::Record {
        seq,
        payload: &rest[HEADER..HEADER + len],
        size,
    }
}

fn seal(bytes: &mut Vec<u8>) {
    bytes.extend_from_slice(SEAL);
    let crc = crc32fast::hash(bytes);
    bytes.extend_from_slice(&crc.to_le_bytes());
}

fn unseal<'a>(path: &Path, bytes: &'a [u8], expected: bool) -> Result<&'a [u8]> {
    let sealed = bytes
        .split_last_chunk::<TRAILER>()
        .and_then(|(covered, crc)| {
            covered
                .strip_suffix(SEAL)
                .map(|plain| (plain, covered, crc))
        })
        .filter(|(plain, _, _)| plain.len() >= SNAPSHOT_HEADER);
    match sealed {
        Some((plain, covered, crc)) if crc32fast::hash(covered) == u32::from_le_bytes(*crc) => {
            Ok(plain)
        }
        Some(_) => Err(corrupt(path, "snapshot fails its checksum")),
        None if expected => Err(corrupt(path, "snapshot has lost its checksum")),
        None => Ok(bytes),
    }
}

fn seal_marker(dir: &Path, seq: u64) -> PathBuf {
    dir.join(format!("{SEALED}{seq}"))
}

fn file_names(dir: &Path) -> Result<Vec<OsString>> {
    fs::read_dir(dir)
        .map_err(|e| io_error("Could not list", dir, e))?
        .map(|entry| {
            entry
                .map(|e| e.file_name())
                .map_err(|e| io_error("Could not list", dir, e))
        })
        .collect()
}

fn seal_markers(dir: &Path) -> Result<Vec<u64>> {
    Ok(file_names(dir)?
        .iter()
        .filter_map(|name| {
            let digits = name.to_str()?.strip_prefix(SEALED)?;
            digits
                .parse::<u64>()
                .ok()
                .filter(|seq| seq.to_string() == digits)
        })
        .collect())
}

fn remove_seal_markers(dir: &Path, keep: Option<u64>) -> Result<()> {
    seal_markers(dir)?
        .into_iter()
        .filter(|seq| Some(*seq) != keep)
        .map(|seq| seal_marker(dir, seq))
        .try_for_each(|path| {
            fs::remove_file(&path)
                .map_err(|e| io_error("Could not remove the old snapshot marker", &path, e))
        })
}

fn read_snapshot(dir: &Path) -> Result<(u64, Vec<u8>)> {
    let path = dir.join(SNAPSHOT);
    let bytes = match fs::read(&path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok((0, Vec::new())),
        Err(e) => return Err(io_error("Could not read", &path, e)),
        Ok(bytes) => bytes,
    };
    if bytes.len() < SNAPSHOT_HEADER || !bytes.starts_with(MAGIC) {
        return Err(corrupt(&path, "not a WebBoard snapshot"));
    }
    let seq = u64::from_le_bytes(
        bytes[MAGIC.len()..SNAPSHOT_HEADER]
            .try_into()
            .expect("8-byte slice"),
    );
    let expected = seal_markers(dir)?.into_iter().any(|marked| marked >= seq);
    let body = &unseal(&path, &bytes, expected)?[SNAPSHOT_HEADER..];
    if body.len() > u32::MAX as usize {
        return Err(corrupt(&path, "snapshot is larger than 4 GiB"));
    }
    Ok((seq, body.to_vec()))
}

fn segment_first(name: &OsStr, dir: &Path) -> Option<Result<u64>> {
    let digits = name.to_str()?.strip_prefix("seg-")?.strip_suffix(".log")?;
    let not_a_number = || corrupt(&dir.join(name), "segment name is not seg-<number>.log");
    Some(
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
            Err(not_a_number())
        } else {
            digits.parse::<u64>().map_err(|_| not_a_number())
        },
    )
}

fn list_segments(dir: &Path) -> Result<Vec<Segment>> {
    let mut segments = file_names(dir)?
        .iter()
        .filter_map(|name| {
            segment_first(name, dir).map(|first| {
                first.map(|first| Segment {
                    first,
                    path: dir.join(name),
                })
            })
        })
        .collect::<Result<Vec<_>>>()?;
    segments.sort_by_key(|s| s.first);
    match segments.windows(2).find(|w| w[0].first == w[1].first) {
        Some(w) => Err(corrupt(
            &w[1].path,
            &format!("two segments start at seq {}", w[1].first),
        )),
        None => Ok(segments),
    }
}

fn truncate(path: &Path, len: u64) -> Result<()> {
    OpenOptions::new()
        .write(true)
        .open(path)
        .and_then(|f| f.set_len(len).and_then(|()| f.sync_all()))
        .map_err(|e| io_error("Could not cut the torn record from", path, e))
}

#[cfg(unix)]
fn cut_back(file: &File, _path: &Path, len: u64) -> io::Result<()> {
    file.set_len(len)
}

#[cfg(target_os = "windows")]
fn cut_back(_file: &File, path: &Path, len: u64) -> io::Result<()> {
    OpenOptions::new().write(true).open(path)?.set_len(len)
}

fn torn_path(seg: &Path, offset: usize) -> PathBuf {
    let mut name = seg.as_os_str().to_os_string();
    name.push(format!(".torn-{offset}"));
    PathBuf::from(name)
}

fn save_torn(dir: &Path, seg: &Path, offset: usize, tail: &[u8]) -> Result<()> {
    let path = torn_path(seg, offset);
    File::create(&path)
        .and_then(|mut f| f.write_all(tail).and_then(|()| f.sync_all()))
        .map_err(|e| io_error("Could not keep the torn record in", &path, e))?;
    sync_dir(dir)
}

fn later_record(tail: &[u8], after: Option<u64>) -> Option<(usize, u64)> {
    (1..tail.len()).find_map(|i| match parse_record(&tail[i..]) {
        Parsed::Record { seq, .. } if after.is_none_or(|prev| seq > prev) => Some((i, seq)),
        _ => None,
    })
}

struct Scan {
    snapshot_seq: u64,
    last: Option<u64>,
    last_record: Option<Vec<u8>>,
    records: Vec<(u64, Vec<u8>)>,
    torn: bool,
}

impl Scan {
    fn segment(&mut self, dir: &Path, seg: &Segment, is_last: bool) -> Result<u64> {
        let bytes = fs::read(&seg.path).map_err(|e| io_error("Could not read", &seg.path, e))?;
        if bytes.is_empty() && !is_last {
            return Err(corrupt(
                &seg.path,
                &format!("segment is empty, but it should start at seq {}", seg.first),
            ));
        }
        let mut offset = 0usize;
        let mut last_payload: Option<&[u8]> = None;
        while offset < bytes.len() {
            match parse_record(&bytes[offset..]) {
                Parsed::Record { seq, payload, size } => {
                    if offset == 0 && seq != seg.first {
                        return Err(corrupt(
                            &seg.path,
                            &format!(
                                "first record has seq {seq}, but the segment is named for seq {}",
                                seg.first
                            ),
                        ));
                    }
                    if let Some(prev) = self.last.filter(|prev| seq <= *prev) {
                        return Err(corrupt(
                            &seg.path,
                            &format!("record at offset {offset} has seq {seq}, not after {prev}"),
                        ));
                    }
                    self.last = Some(seq);
                    last_payload = Some(payload);
                    if seq > self.snapshot_seq {
                        self.records.push((seq, payload.to_vec()));
                    }
                    offset += size;
                }
                Parsed::Short | Parsed::BadCrc if is_last => {
                    let tail = &bytes[offset..];
                    if let Some((at, seq)) = later_record(tail, self.last) {
                        return Err(corrupt(
                            &seg.path,
                            &format!(
                                "record at offset {offset} is damaged, but an intact record with seq {seq} follows at offset {}",
                                offset + at
                            ),
                        ));
                    }
                    save_torn(dir, &seg.path, offset, tail)?;
                    truncate(&seg.path, offset as u64)?;
                    self.torn = true;
                    break;
                }
                Parsed::Short => {
                    return Err(corrupt(
                        &seg.path,
                        &format!("record at offset {offset} is cut short"),
                    ))
                }
                Parsed::BadCrc => {
                    return Err(corrupt(
                        &seg.path,
                        &format!("record at offset {offset} fails its checksum"),
                    ))
                }
            }
        }
        if let Some(payload) = last_payload {
            self.last_record = Some(payload.to_vec());
        }
        Ok(offset as u64)
    }
}

fn scan(dir: &Path) -> Result<(State, Loaded)> {
    let (snapshot_seq, snapshot) = read_snapshot(dir)?;
    let mut segments = list_segments(dir)?;
    let mut scanned = Scan {
        snapshot_seq,
        last: None,
        last_record: None,
        records: Vec::new(),
        torn: false,
    };
    let count = segments.len();
    let mut lens = segments
        .iter()
        .enumerate()
        .map(|(i, seg)| scanned.segment(dir, seg, i + 1 == count))
        .collect::<Result<Vec<u64>>>()?;
    if lens.last() == Some(&0) {
        let seg = segments.pop().expect("a segment per length");
        lens.pop();
        fs::remove_file(&seg.path)
            .map_err(|e| io_error("Could not remove the empty segment", &seg.path, e))?;
        sync_dir(dir)?;
    }
    let open = segments
        .last()
        .zip(lens.last())
        .map(|(seg, &len)| {
            OpenOptions::new()
                .append(true)
                .open(&seg.path)
                .map(|file| OpenSegment { file, len })
                .map_err(|e| io_error("Could not open", &seg.path, e))
        })
        .transpose()?;
    let Scan {
        last,
        last_record,
        records,
        torn,
        ..
    } = scanned;
    let last_seq = last.map_or(snapshot_seq, |l| l.max(snapshot_seq));
    Ok((
        State {
            snapshot_seq,
            last_seq,
            last_record,
            segments,
            open,
        },
        Loaded {
            torn,
            snapshot,
            snapshot_seq,
            records,
            last_seq,
        },
    ))
}

fn ensure<'a>(
    dir: &Path,
    state: &'a mut Option<State>,
    torn_unreported: &mut bool,
) -> Result<&'a mut State> {
    if state.is_none() {
        let (scanned, loaded) = scan(dir)?;
        *torn_unreported |= loaded.torn;
        *state = Some(scanned);
    }
    Ok(state.as_mut().expect("state was set above"))
}

fn write_snapshot(dir: &Path, seq: u64, body: &[u8]) -> Result<()> {
    let tmp = dir.join(SNAPSHOT_TMP);
    let path = dir.join(SNAPSHOT);
    let mut bytes = Vec::with_capacity(SNAPSHOT_HEADER + body.len() + SEAL.len() + TRAILER);
    bytes.extend_from_slice(MAGIC);
    bytes.extend_from_slice(&seq.to_le_bytes());
    bytes.extend_from_slice(body);
    if body.is_empty() {
        remove_seal_markers(dir, None)?;
        sync_dir(dir)?;
    } else {
        seal(&mut bytes);
    }
    File::create(&tmp)
        .and_then(|mut f| f.write_all(&bytes).and_then(|()| f.sync_all()))
        .map_err(|e| io_error("Could not write", &tmp, e))?;
    fs::rename(&tmp, &path).map_err(|e| io_error("Could not rename into", &path, e))?;
    sync_dir(dir)?;
    if body.is_empty() {
        return Ok(());
    }
    #[cfg(test)]
    pause(dir, "before-marker");
    let marker = seal_marker(dir, seq);
    File::create(&marker).map_err(|e| io_error("Could not create", &marker, e))?;
    remove_seal_markers(dir, Some(seq))?;
    sync_dir(dir)
}

#[cfg(test)]
fn pause_requested(point: &str) -> bool {
    std::env::var("WEBBOARD_STORE_PAUSE").is_ok_and(|p| p == point)
}

#[cfg(test)]
fn pause(dir: &Path, point: &str) {
    if pause_requested(point) {
        fs::write(dir.join("paused"), b"").expect("write the pause marker");
        loop {
            std::thread::park();
        }
    }
}

#[cfg(test)]
fn pause_mid_append(file: &mut File, record: &[u8], dir: &Path) -> io::Result<()> {
    if pause_requested("append-mid") {
        let half = HEADER + (record.len() - HEADER - TRAILER) / 2;
        file.write_all(&record[..half])?;
        file.sync_data()?;
        pause(dir, "append-mid");
    }
    Ok(())
}

#[cfg(test)]
fn injected_fault(file: &mut File, record: &[u8], fail: bool) -> io::Result<()> {
    if fail {
        file.write_all(&record[..record.len() / 2])?;
        return Err(io::Error::other("injected append fault"));
    }
    Ok(())
}

impl DocStore {
    pub fn open(dir: &Path) -> Result<Self> {
        Self::open_with(dir, SEGMENT_MAX_BYTES)
    }

    pub(crate) fn open_with(dir: &Path, segment_max: u64) -> Result<Self> {
        fs::create_dir_all(dir).map_err(|e| io_error("Could not create", dir, e))?;
        let path = dir.join(LOCK);
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&path)
            .map_err(|e| io_error("Could not open", &path, e))?;
        lock_waiting(&lock, &path, &doc_id(dir))?;
        Ok(Self {
            dir: dir.to_path_buf(),
            segment_max,
            _lock: lock,
            state: None,
            torn_unreported: false,
            #[cfg(test)]
            fail_next_append: false,
        })
    }

    pub fn load(&mut self) -> Result<Loaded> {
        self.state = None;
        let (state, mut loaded) = scan(&self.dir)?;
        loaded.torn |= std::mem::take(&mut self.torn_unreported);
        self.state = Some(state);
        Ok(loaded)
    }

    pub fn append(&mut self, seq: u64, bytes: &[u8]) -> Result<()> {
        let result = self.try_append(seq, bytes);
        if result.as_ref().is_err_and(|e| e.code != "store.seq") {
            self.state = None;
        }
        result
    }

    pub fn compact(&mut self, seq: u64, state: &[u8]) -> Result<()> {
        let result = self.try_compact(seq, state);
        if result.as_ref().is_err_and(|e| e.code != "store.seq") {
            self.state = None;
        }
        result
    }

    fn try_append(&mut self, seq: u64, bytes: &[u8]) -> Result<()> {
        let len = u32::try_from(bytes.len()).map_err(|_| too_large("an update", bytes.len()))?;
        let Self {
            dir,
            segment_max,
            state,
            torn_unreported,
            #[cfg(test)]
            fail_next_append,
            ..
        } = self;
        let state = ensure(dir, state, torn_unreported)?;
        if seq == state.last_seq && state.last_record.as_deref() == Some(bytes) {
            return Ok(());
        }
        if seq <= state.last_seq {
            return Err(CommandError::new(
                "store.seq",
                format!("seq {seq} is not after {}", state.last_seq),
            ));
        }
        if state.last_seq == 0 && seq > 1 {
            return Err(CommandError::new(
                "store.seq",
                format!("seq {seq} into an empty document"),
            ));
        }
        let record = encode_record(seq, bytes, len);
        let size = record.len() as u64;
        let roll = state
            .open
            .as_ref()
            .is_none_or(|o| o.len > 0 && o.len + size > *segment_max);
        if roll {
            state.open = None;
            let path = dir.join(format!("seg-{seq}.log"));
            let file = OpenOptions::new()
                .append(true)
                .create_new(true)
                .open(&path)
                .map_err(|e| io_error("Could not create", &path, e))?;
            sync_dir(dir)?;
            state.segments.push(Segment { first: seq, path });
            state.open = Some(OpenSegment { file, len: 0 });
        }
        let path = &state
            .segments
            .last()
            .expect("an open segment is listed")
            .path;
        let open = state.open.as_mut().expect("a segment is open");
        #[cfg(test)]
        pause_mid_append(&mut open.file, &record, dir)
            .map_err(|e| io_error("Could not append to", path, e))?;
        #[cfg(test)]
        let ready = injected_fault(&mut open.file, &record, std::mem::take(fail_next_append));
        #[cfg(not(test))]
        let ready = io::Result::Ok(());
        match ready
            .and_then(|()| open.file.write_all(&record))
            .and_then(|()| open.file.sync_data())
        {
            Ok(()) => {
                open.len += size;
                state.last_seq = seq;
                state.last_record = Some(bytes.to_vec());
                Ok(())
            }
            Err(e) => match cut_back(&open.file, path, open.len) {
                Ok(()) => Err(io_error("Could not append to", path, e)),
                Err(t) => Err(CommandError::new(
                    "store.io",
                    format!(
                        "Could not append to {}: {e}; cutting the partial record back failed: {t}",
                        path.display()
                    ),
                )),
            },
        }
    }

    fn try_compact(&mut self, seq: u64, body: &[u8]) -> Result<()> {
        u32::try_from(body.len()).map_err(|_| too_large("a snapshot", body.len()))?;
        let Self {
            dir,
            state,
            torn_unreported,
            ..
        } = self;
        let state = ensure(dir, state, torn_unreported)?;
        if seq < state.snapshot_seq || seq > state.last_seq {
            return Err(CommandError::new(
                "store.seq",
                format!(
                    "compact seq {seq} is not between {} and {}",
                    state.snapshot_seq, state.last_seq
                ),
            ));
        }
        write_snapshot(dir, seq, body)?;
        #[cfg(test)]
        pause(dir, "after-rename");
        state.open = None;
        let ends: Vec<u64> = state
            .segments
            .windows(2)
            .map(|w| w[1].first - 1)
            .chain(state.segments.last().map(|_| state.last_seq))
            .collect();
        let (covered, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut state.segments)
            .into_iter()
            .zip(ends)
            .partition(|(_, end)| *end <= seq);
        covered.iter().try_for_each(|(seg, _)| {
            fs::remove_file(&seg.path)
                .map_err(|e| io_error("Could not remove the compacted segment", &seg.path, e))
        })?;
        if !covered.is_empty() {
            sync_dir(dir)?;
        }
        state.segments = kept.into_iter().map(|(seg, _)| seg).collect();
        if state.segments.is_empty() {
            state.last_record = None;
        }
        state.snapshot_seq = seq;
        Ok(())
    }
}

fn check_id(id: &str) -> Result<()> {
    let valid = (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if valid {
        Ok(())
    } else {
        Err(CommandError::new(
            "store.io",
            format!("invalid document id: {id:?}"),
        ))
    }
}

type DocTable = HashMap<String, Arc<Mutex<DocStore>>>;

#[derive(Debug, Clone)]
pub struct Store {
    root: PathBuf,
    docs: Arc<Mutex<DocTable>>,
    #[cfg(test)]
    fail_next_sync: Arc<AtomicBool>,
}

impl Store {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            docs: Arc::new(Mutex::new(HashMap::new())),
            #[cfg(test)]
            fail_next_sync: Arc::new(AtomicBool::new(false)),
        }
    }

    fn sync_root(&self) -> Result<()> {
        #[cfg(test)]
        if self.fail_next_sync.swap(false, Ordering::SeqCst) {
            return Err(io_error(
                "Could not sync the directory",
                &self.root,
                io::Error::other("injected sync fault"),
            ));
        }
        sync_dir(&self.root)
    }

    fn table(&self) -> Result<std::sync::MutexGuard<'_, DocTable>> {
        self.docs.lock().map_err(|_| {
            CommandError::new(
                "store.io",
                "The document table is unusable after an earlier panic; restart WebBoard.",
            )
        })
    }

    pub fn doc(&self, id: &str) -> Result<Arc<Mutex<DocStore>>> {
        check_id(id)?;
        let mut docs = self.table()?;
        match docs.entry(id.to_string()) {
            Entry::Occupied(e) => Ok(Arc::clone(e.get())),
            Entry::Vacant(v) => {
                let doc = DocStore::open(&self.root.join(id))?;
                Ok(Arc::clone(v.insert(Arc::new(Mutex::new(doc)))))
            }
        }
    }

    pub fn set_aside(&self, id: &str, secs: u64) -> Result<()> {
        check_id(id)?;
        let mut docs = self.table()?;
        let dir = self.root.join(id);
        if !dir.is_dir() {
            return Err(CommandError::new("store.io", format!("no document {id}")));
        }
        let target = self.root.join(format!("{id}.bad-{secs}"));
        if target.exists() {
            return Err(CommandError::new(
                "store.io",
                format!("{} already exists", target.display()),
            ));
        }
        if docs.get(id).is_some_and(|d| Arc::strong_count(d) > 1) {
            return Err(CommandError::new(
                "store.locked",
                format!("Plan {id} is still being saved in this window; try again."),
            ));
        }
        let held = match docs.remove(id) {
            Some(doc) => Held::Doc(doc),
            None => Held::File(lock_dir(&dir, id)?),
        };
        let (moved, held) = rename_held(&dir, &target, held);
        if let Err(e) = moved {
            if let Some(Held::Doc(doc)) = held {
                docs.insert(id.to_string(), doc);
            }
            return Err(CommandError::new(
                "store.io",
                format!(
                    "Could not move {} to {}: {e}",
                    dir.display(),
                    target.display()
                ),
            ));
        }
        sync_dir(&self.root).map_err(|e| {
            CommandError::new(
                "store.io",
                format!(
                    "{} was moved to {}, but {}",
                    dir.display(),
                    target.display(),
                    e.message
                ),
            )
        })?;
        match held {
            Some(Held::Doc(doc)) => drop(doc),
            Some(Held::File(lock)) => lock
                .unlock()
                .map_err(|e| io_error("Could not unlock", &target.join(LOCK), e))?,
            None => {}
        }
        drop(docs);
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        check_id(id)?;
        if is_plan_list(id) {
            return Err(CommandError::new("store.not_a_plan", NOT_A_PLAN));
        }
        let mut docs = self.table()?;
        if docs.get(id).is_some_and(|d| Arc::strong_count(d) > 1) {
            return Err(CommandError::new(
                "store.locked",
                format!("Plan {id} is still being saved in this window; try again."),
            ));
        }
        let dir = self.root.join(id);
        let folder = plan_folder(&dir)?;
        let held = match docs.remove(id) {
            Some(doc) => Some(Held::Doc(doc)),
            None if folder => Some(Held::File(lock_dir(&dir, id)?)),
            None => None,
        };
        let Some(copies) = self.copies(id)? else {
            return Ok(());
        };
        let targets: Vec<PathBuf> = copies
            .into_iter()
            .chain(held.is_some().then_some(dir))
            .collect();
        if targets.is_empty() {
            return Ok(());
        }
        let removed = remove_in_order(&targets);
        drop(held);
        match removed {
            Err(e) => Err(match self.sync_root() {
                Ok(()) => e,
                Err(s) => CommandError::new("store.io", format!("{} {}", e.message, s.message)),
            }),
            Ok(()) => self.sync_root().map_err(|e| {
                CommandError::new(
                    "store.unsynced",
                    format!("Removed {}. {}", shown(&targets), e.message),
                )
            }),
        }
    }

    fn copies(&self, id: &str) -> Result<Option<Vec<PathBuf>>> {
        let entries = match fs::read_dir(&self.root) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(io_error("Could not list", &self.root, e)),
            Ok(entries) => entries,
        };
        let mut copies: Vec<PathBuf> = entries
            .map(|entry| {
                entry
                    .map(|e| e.file_name())
                    .map_err(|e| io_error("Could not list", &self.root, e))
            })
            .collect::<Result<Vec<_>>>()?
            .into_iter()
            .filter(|name| {
                name.to_str().is_some_and(|name| {
                    is_set_aside(name) && name.rsplit_once(".bad-").is_some_and(|(of, _)| of == id)
                })
            })
            .map(|name| self.root.join(name))
            .collect();
        copies.sort();
        Ok(Some(copies))
    }

    pub fn list(&self) -> Result<Vec<String>> {
        let entries = match fs::read_dir(&self.root) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(io_error("Could not list", &self.root, e)),
            Ok(entries) => entries,
        };
        let mut ids = entries
            .map(|entry| {
                entry
                    .and_then(|e| Ok((e.file_name(), e.file_type()?.is_dir())))
                    .map_err(|e| io_error("Could not list", &self.root, e))
            })
            .collect::<Result<Vec<_>>>()?
            .into_iter()
            .filter(|(_, is_dir)| *is_dir)
            .map(|(name, _)| self.listed_id(&name))
            .filter_map(Result::transpose)
            .collect::<Result<Vec<_>>>()?;
        ids.sort();
        Ok(ids)
    }

    fn listed_id(&self, name: &OsStr) -> Result<Option<String>> {
        match name.to_str() {
            Some(id) if check_id(id).is_ok() => Ok(Some(id.to_string())),
            Some(name) if is_set_aside(name) => Ok(None),
            _ => Err(CommandError::new(
                "store.foreign",
                self.root.join(name).display().to_string(),
            )),
        }
    }
}

fn plan_folder(dir: &Path) -> Result<bool> {
    match fs::symlink_metadata(dir) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(io_error("Could not read", dir, e)),
        Ok(meta) if meta.is_dir() => Ok(true),
        Ok(_) => Err(CommandError::new(
            "store.io",
            format!("{} is not a plan folder", dir.display()),
        )),
    }
}

fn shown(paths: &[PathBuf]) -> String {
    paths
        .iter()
        .map(|p| p.display().to_string())
        .collect::<Vec<_>>()
        .join(", ")
}

fn remove_in_order(targets: &[PathBuf]) -> Result<()> {
    targets
        .iter()
        .enumerate()
        .try_for_each(|(i, path)| match fs::remove_dir_all(path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => {
                let removed = match &targets[..i] {
                    [] => "Nothing was removed.".to_string(),
                    done => format!("Removed {}.", shown(done)),
                };
                let kept = match &targets[i + 1..] {
                    [] => String::new(),
                    rest => format!(" Still on disk: {}.", shown(rest)),
                };
                Err(CommandError::new(
                    "store.io",
                    format!(
                        "Could not remove {}: {e}. {removed} {} is partly removed or untouched.{kept}",
                        path.display(),
                        path.display()
                    ),
                ))
            }
            _ => Ok(()),
        })
}

enum Held {
    Doc(Arc<Mutex<DocStore>>),
    File(File),
}

#[cfg(unix)]
fn rename_held(dir: &Path, target: &Path, held: Held) -> (io::Result<()>, Option<Held>) {
    (fs::rename(dir, target), Some(held))
}

#[cfg(target_os = "windows")]
fn rename_held(dir: &Path, target: &Path, held: Held) -> (io::Result<()>, Option<Held>) {
    drop(held);
    (fs::rename(dir, target), None)
}

fn lock_dir(dir: &Path, id: &str) -> Result<File> {
    let path = dir.join(LOCK);
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&path)
        .map_err(|e| io_error("Could not open", &path, e))?;
    lock_waiting(&lock, &path, id)?;
    Ok(lock)
}

fn lock_waiting(lock: &File, path: &Path, id: &str) -> Result<()> {
    let start = Instant::now();
    loop {
        match lock.try_lock() {
            Ok(()) => return Ok(()),
            Err(TryLockError::WouldBlock) if start.elapsed() < LOCK_WAIT => {
                std::thread::sleep(LOCK_RETRY)
            }
            Err(TryLockError::WouldBlock) => return Err(locked_error(id)),
            Err(TryLockError::Error(e)) => return Err(io_error("Could not lock", path, e)),
        }
    }
}

fn is_set_aside(name: &str) -> bool {
    name.rsplit_once(".bad-").is_some_and(|(id, secs)| {
        check_id(id).is_ok() && !secs.is_empty() && secs.bytes().all(|b| b.is_ascii_digit())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::process::{Command, Stdio};
    use tempfile::TempDir;

    fn payload(seq: u64) -> Vec<u8> {
        format!("u{seq}").into_bytes()
    }

    fn seg_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.starts_with("seg-") && n.ends_with(".log"))
            .collect();
        names.sort();
        names
    }

    fn append_range(s: &mut DocStore, seqs: std::ops::RangeInclusive<u64>) {
        seqs.for_each(|seq| s.append(seq, &payload(seq)).unwrap());
    }

    fn seqs(l: &Loaded) -> Vec<u64> {
        l.records.iter().map(|(seq, _)| *seq).collect()
    }

    #[test]
    fn append_then_load() {
        let tmp = TempDir::new().unwrap();
        {
            let mut s = DocStore::open(tmp.path()).unwrap();
            append_range(&mut s, 1..=3);
        }
        let mut s = DocStore::open(tmp.path()).unwrap();
        let l = s.load().unwrap();
        assert!(!l.torn);
        assert_eq!(l.snapshot, Vec::<u8>::new());
        assert_eq!(l.snapshot_seq, 0);
        assert_eq!(
            l.records,
            (1..=3).map(|q| (q, payload(q))).collect::<Vec<_>>()
        );
        assert_eq!(l.last_seq, 3);
    }

    #[test]
    fn seq_must_increase() {
        let tmp = TempDir::new().unwrap();
        let mut s = DocStore::open(tmp.path()).unwrap();
        append_range(&mut s, 1..=2);
        s.append(3, b"a").unwrap();
        assert_eq!(
            s.append(3, b"b").unwrap_err(),
            CommandError::new("store.seq", "seq 3 is not after 3")
        );
        assert_eq!(seqs(&s.load().unwrap()), [1, 2, 3]);
        assert_eq!(s.load().unwrap().records[2], (3, b"a".to_vec()));
    }

    #[test]
    fn resend_of_the_last_record_is_accepted() {
        let tmp = TempDir::new().unwrap();
        let mut s = DocStore::open(tmp.path()).unwrap();
        append_range(&mut s, 1..=2);
        let before = fs::read(tmp.path().join("seg-1.log")).unwrap();
        s.append(2, &payload(2)).unwrap();
        assert_eq!(fs::read(tmp.path().join("seg-1.log")).unwrap(), before);
        assert_eq!(
            s.append(2, b"other").unwrap_err(),
            CommandError::new("store.seq", "seq 2 is not after 2")
        );
        assert_eq!(
            s.append(1, &payload(1)).unwrap_err(),
            CommandError::new("store.seq", "seq 1 is not after 2")
        );
        drop(s);
        let mut s = DocStore::open(tmp.path()).unwrap();
        s.append(2, &payload(2)).unwrap();
        assert_eq!(
            s.append(2, b"other").unwrap_err(),
            CommandError::new("store.seq", "seq 2 is not after 2")
        );
        assert_eq!(fs::read(tmp.path().join("seg-1.log")).unwrap(), before);
        assert_eq!(seqs(&s.load().unwrap()), [1, 2]);
        s.compact(2, b"S").unwrap();
        assert_eq!(
            s.append(2, &payload(2)).unwrap_err(),
            CommandError::new("store.seq", "seq 2 is not after 2")
        );
    }

    #[test]
    fn empty_doc_starts_at_seq_one() {
        let tmp = TempDir::new().unwrap();
        let mut s = DocStore::open(tmp.path()).unwrap();
        assert_eq!(
            s.append(2, &payload(2)).unwrap_err(),
            CommandError::new("store.seq", "seq 2 into an empty document")
        );
        assert_eq!(seg_names(tmp.path()), Vec::<String>::new());
        s.append(1, &payload(1)).unwrap();
        s.append(3, &payload(3)).unwrap();
        assert_eq!(seqs(&s.load().unwrap()), [1, 3]);
    }

    #[test]
    fn compact_keeps_later_records() {
        let tmp = TempDir::new().unwrap();
        {
            let mut s = DocStore::open(tmp.path()).unwrap();
            append_range(&mut s, 1..=5);
            s.compact(3, b"S").unwrap();
            s.append(6, &payload(6)).unwrap();
            assert_eq!(seg_names(tmp.path()), ["seg-1.log", "seg-6.log"]);
        }
        let mut s = DocStore::open(tmp.path()).unwrap();
        let l = s.load().unwrap();
        assert_eq!(l.snapshot, b"S".to_vec());
        assert_eq!(l.snapshot_seq, 3);
        assert_eq!(seqs(&l), vec![4, 5, 6]);
        assert_eq!(l.last_seq, 6);
        assert!(!l.torn);
    }

    #[test]
    fn compact_deletes_covered_segments() {
        let tmp = TempDir::new().unwrap();
        let mut s = DocStore::open_with(tmp.path(), 54).unwrap();
        append_range(&mut s, 1..=9);
        assert_eq!(
            seg_names(tmp.path()),
            ["seg-1.log", "seg-4.log", "seg-7.log"]
        );
        s.compact(6, b"S").unwrap();
        assert_eq!(seg_names(tmp.path()), ["seg-7.log"]);
        let l = s.load().unwrap();
        assert_eq!(l.snapshot_seq, 6);
        assert_eq!(seqs(&l), vec![7, 8, 9]);
    }

    #[test]
    fn compact_seq_bounds() {
        let tmp = TempDir::new().unwrap();
        let mut s = DocStore::open(tmp.path()).unwrap();
        append_range(&mut s, 1..=9);
        s.compact(3, b"S").unwrap();
        assert_eq!(
            s.compact(0, b"S").unwrap_err(),
            CommandError::new("store.seq", "compact seq 0 is not between 3 and 9")
        );
        assert_eq!(
            s.compact(10, b"S").unwrap_err(),
            CommandError::new("store.seq", "compact seq 10 is not between 3 and 9")
        );
        assert_eq!(s.load().unwrap().snapshot_seq, 3);
    }

    #[test]
    fn bad_crc_mid_log_is_corrupt() {
        let tmp = TempDir::new().unwrap();
        {
            let mut s = DocStore::open(tmp.path()).unwrap();
            append_range(&mut s, 1..=3);
        }
        let seg = tmp.path().join("seg-1.log");
        let mut bytes = fs::read(&seg).unwrap();
        bytes[18 + 12] ^= 0xff;
        fs::write(&seg, &bytes).unwrap();
        let e = DocStore::open(tmp.path()).unwrap().load().unwrap_err();
        assert_eq!(e.code, "store.corrupt");
        assert!(e.message.contains("seg-1.log"), "{}", e.message);
        assert!(e.message.contains("offset 18"), "{}", e.message);
        assert_eq!(fs::read(&seg).unwrap(), bytes);
    }

    #[test]
    fn bad_crc_last_record_is_torn() {
        let tmp = TempDir::new().unwrap();
        {
            let mut s = DocStore::open(tmp.path()).unwrap();
            append_range(&mut s, 1..=3);
        }
        let seg = tmp.path().join("seg-1.log");
        let mut bytes = fs::read(&seg).unwrap();
        bytes[36 + 12] ^= 0xff;
        fs::write(&seg, &bytes).unwrap();
        let l = DocStore::open(tmp.path()).unwrap().load().unwrap();
        assert!(l.torn);
        assert_eq!(seqs(&l), vec![1, 2]);
        assert_eq!(fs::read(&seg).unwrap().len(), 36);
    }

    #[test]
    fn bad_doc_ids_refused() {
        let tmp = TempDir::new().unwrap();
        let store = Store::new(tmp.path().join("docs"));
        ["../x".to_string(), String::new(), "a".repeat(65)]
            .iter()
            .for_each(|id| {
                let e = store.doc(id).unwrap_err();
                assert_eq!(e.code, "store.io");
                assert!(e.message.contains("invalid document id"), "{}", e.message);
            });
        store.doc(&"a".repeat(64)).unwrap();
        assert!(!tmp.path().join("x").exists());
    }

    #[test]
    fn list_docs() {
        let tmp = TempDir::new().unwrap();
        let store = Store::new(tmp.path().join("docs"));
        assert_eq!(store.list().unwrap(), Vec::<String>::new());
        store.doc("local").unwrap();
        store.doc("ab12").unwrap();
        fs::create_dir(tmp.path().join("docs/ab12.bad-1700000000")).unwrap();
        assert_eq!(store.list().unwrap(), ["ab12", "local"]);
        assert!(Arc::ptr_eq(
            &store.doc("local").unwrap(),
            &store.doc("local").unwrap()
        ));
    }

    #[test]
    fn loaded_encode_layout() {
        let l = Loaded {
            torn: true,
            snapshot: b"S".to_vec(),
            snapshot_seq: 3,
            records: vec![(4, b"ab".to_vec())],
            last_seq: 4,
        };
        let mut want = vec![0x01];
        want.extend_from_slice(&4u64.to_le_bytes());
        want.extend_from_slice(&2u32.to_le_bytes());
        want.extend_from_slice(&1u32.to_le_bytes());
        want.extend_from_slice(b"S");
        want.extend_from_slice(&2u32.to_le_bytes());
        want.extend_from_slice(b"ab");
        assert_eq!(l.encode(), want);
    }

    fn raw_records(seqs: impl IntoIterator<Item = u64>) -> Vec<u8> {
        seqs.into_iter()
            .flat_map(|q| {
                let p = payload(q);
                encode_record(q, &p, u32::try_from(p.len()).unwrap())
            })
            .collect()
    }

    fn torn_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.contains(".torn-"))
            .collect();
        names.sort();
        names
    }

    fn corrupt_load(dir: &Path) -> CommandError {
        let e = DocStore::open(dir).unwrap().load().unwrap_err();
        assert_eq!(e.code, "store.corrupt", "{}", e.message);
        e
    }

    fn seg1_full_and_empty_seg4(dir: &Path) -> Vec<u8> {
        {
            let mut s = DocStore::open_with(dir, 54).unwrap();
            append_range(&mut s, 1..=3);
        }
        File::create(dir.join("seg-4.log")).unwrap();
        let seg1 = fs::read(dir.join("seg-1.log")).unwrap();
        assert_eq!(seg1.len(), 54);
        seg1
    }

    #[test]
    fn empty_last_segment_reopens_the_previous_at_its_length() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let seg1 = seg1_full_and_empty_seg4(dir);
        let mut s = DocStore::open_with(dir, 54).unwrap();
        let l = s.load().unwrap();
        assert!(!l.torn);
        assert_eq!(seqs(&l), vec![1, 2, 3]);
        assert_eq!(seg_names(dir), ["seg-1.log"]);
        append_range(&mut s, 4..=5);
        assert_eq!(fs::read(dir.join("seg-1.log")).unwrap(), seg1);
        assert_eq!(seg_names(dir), ["seg-1.log", "seg-4.log"]);
        assert_eq!(seqs(&s.load().unwrap()), vec![1, 2, 3, 4, 5]);
    }

    #[test]
    fn append_failure_after_reopen_keeps_acked_records() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let seg1 = seg1_full_and_empty_seg4(dir);
        let mut s = DocStore::open_with(dir, 54).unwrap();
        s.load().unwrap();
        s.fail_next_append = true;
        let e = s.append(4, &payload(4)).unwrap_err();
        assert_eq!(e.code, "store.io");
        assert!(e.message.contains("injected append fault"), "{}", e.message);
        assert_eq!(fs::read(dir.join("seg-1.log")).unwrap(), seg1);
        append_range(&mut s, 4..=5);
        assert_eq!(fs::read(dir.join("seg-1.log")).unwrap(), seg1);
        assert_eq!(seg_names(dir), ["seg-1.log", "seg-4.log"]);
        let l = s.load().unwrap();
        assert!(!l.torn);
        assert_eq!(seqs(&l), vec![1, 2, 3, 4, 5]);
    }

    #[test]
    fn append_failure_cuts_back_to_the_acked_length() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let seg1 = seg1_full_and_empty_seg4(dir);
        let mut s = DocStore::open(dir).unwrap();
        s.load().unwrap();
        s.fail_next_append = true;
        assert_eq!(s.append(4, &payload(4)).unwrap_err().code, "store.io");
        assert_eq!(fs::read(dir.join("seg-1.log")).unwrap(), seg1);
        s.append(4, &payload(4)).unwrap();
        assert_eq!(seg_names(dir), ["seg-1.log"]);
        assert_eq!(fs::read(dir.join("seg-1.log")).unwrap().len(), 72);
        drop(s);
        let l = DocStore::open(dir).unwrap().load().unwrap();
        assert!(!l.torn);
        assert_eq!(
            l.records,
            (1..=4).map(|q| (q, payload(q))).collect::<Vec<_>>()
        );
    }

    #[test]
    fn a_zero_tail_longer_than_a_header_in_the_last_segment_is_torn() {
        let tmp = TempDir::new().unwrap();
        {
            let mut s = DocStore::open(tmp.path()).unwrap();
            append_range(&mut s, 1..=3);
        }
        let seg = tmp.path().join("seg-1.log");
        let mut bytes = fs::read(&seg).unwrap();
        bytes.extend_from_slice(&[0u8; 40]);
        fs::write(&seg, &bytes).unwrap();
        let l = DocStore::open(tmp.path()).unwrap().load().unwrap();
        assert!(l.torn);
        assert_eq!(seqs(&l), vec![1, 2, 3]);
        assert_eq!(fs::read(&seg).unwrap(), bytes[..54]);
        assert_eq!(torn_names(tmp.path()), ["seg-1.log.torn-54"]);
        assert_eq!(
            fs::read(tmp.path().join("seg-1.log.torn-54")).unwrap(),
            vec![0u8; 40]
        );
    }

    #[test]
    fn a_zero_tail_in_an_earlier_segment_is_corrupt() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        {
            let mut s = DocStore::open_with(dir, 54).unwrap();
            append_range(&mut s, 1..=5);
        }
        assert_eq!(seg_names(dir), ["seg-1.log", "seg-4.log"]);
        let seg = dir.join("seg-1.log");
        let mut bytes = fs::read(&seg).unwrap();
        bytes.extend_from_slice(&[0u8; 40]);
        fs::write(&seg, &bytes).unwrap();
        let e = corrupt_load(dir);
        assert!(e.message.contains("seg-1.log"), "{}", e.message);
        assert!(
            e.message.contains("offset 54 fails its checksum"),
            "{}",
            e.message
        );
        assert_eq!(fs::read(&seg).unwrap(), bytes);
        assert_eq!(torn_names(dir), Vec::<String>::new());
    }

    #[test]
    fn flipped_len_bit_in_last_segment_is_corrupt() {
        let tmp = TempDir::new().unwrap();
        {
            let mut s = DocStore::open(tmp.path()).unwrap();
            append_range(&mut s, 1..=5);
        }
        let seg = tmp.path().join("seg-1.log");
        let mut bytes = fs::read(&seg).unwrap();
        bytes[18 + 11] ^= 0x01;
        fs::write(&seg, &bytes).unwrap();
        let e = corrupt_load(tmp.path());
        assert!(e.message.contains("seg-1.log"), "{}", e.message);
        assert!(e.message.contains("offset 18"), "{}", e.message);
        assert!(e.message.contains("seq 3"), "{}", e.message);
        assert_eq!(fs::read(&seg).unwrap(), bytes);
        assert_eq!(torn_names(tmp.path()), Vec::<String>::new());
    }

    #[test]
    fn torn_tail_is_kept_aside() {
        let tmp = TempDir::new().unwrap();
        {
            let mut s = DocStore::open(tmp.path()).unwrap();
            append_range(&mut s, 1..=3);
        }
        let seg = tmp.path().join("seg-1.log");
        let cut = raw_records([4])[..10].to_vec();
        let mut bytes = fs::read(&seg).unwrap();
        bytes.extend_from_slice(&cut);
        fs::write(&seg, &bytes).unwrap();
        let l = DocStore::open(tmp.path()).unwrap().load().unwrap();
        assert!(l.torn);
        assert_eq!(seqs(&l), vec![1, 2, 3]);
        assert_eq!(fs::read(&seg).unwrap(), bytes[..54]);
        assert_eq!(torn_names(tmp.path()), ["seg-1.log.torn-54"]);
        assert_eq!(fs::read(tmp.path().join("seg-1.log.torn-54")).unwrap(), cut);
        let mut s = DocStore::open(tmp.path()).unwrap();
        let l = s.load().unwrap();
        assert!(!l.torn);
        assert_eq!(seqs(&l), vec![1, 2, 3]);
        s.append(4, &payload(4)).unwrap();
        assert_eq!(seqs(&s.load().unwrap()), vec![1, 2, 3, 4]);
    }

    #[test]
    fn segment_name_must_be_digits() {
        ["seg-+7.log", "seg-abc.log", "seg-.log", "seg-7a.log"]
            .iter()
            .for_each(|name| {
                let tmp = TempDir::new().unwrap();
                fs::write(tmp.path().join(name), raw_records([7])).unwrap();
                let e = corrupt_load(tmp.path());
                assert!(e.message.contains(name), "{}", e.message);
            });
    }

    #[test]
    fn segment_first_seq_must_match_its_name() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("seg-5.log"), raw_records([1, 2])).unwrap();
        let e = corrupt_load(tmp.path());
        assert!(e.message.contains("seg-5.log"), "{}", e.message);
        assert!(e.message.contains("named for seq 5"), "{}", e.message);
    }

    #[test]
    fn duplicate_segment_starts_are_corrupt() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("seg-1.log"), raw_records([1])).unwrap();
        fs::write(tmp.path().join("seg-01.log"), raw_records([1])).unwrap();
        let e = corrupt_load(tmp.path());
        assert!(
            e.message.contains("two segments start at seq 1"),
            "{}",
            e.message
        );
    }

    #[test]
    fn empty_earlier_segment_is_corrupt() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("seg-1.log"), b"").unwrap();
        fs::write(tmp.path().join("seg-4.log"), raw_records([4])).unwrap();
        let e = corrupt_load(tmp.path());
        assert!(e.message.contains("seg-1.log"), "{}", e.message);
        assert!(e.message.contains("segment is empty"), "{}", e.message);
    }

    #[test]
    fn bad_snapshot_is_corrupt() {
        let mut short = MAGIC.to_vec();
        short.extend_from_slice(&[0; 7]);
        let mut bad_magic = b"XBS1".to_vec();
        bad_magic.extend_from_slice(&3u64.to_le_bytes());
        [short, bad_magic].iter().for_each(|bytes| {
            let tmp = TempDir::new().unwrap();
            fs::write(tmp.path().join(SNAPSHOT), bytes).unwrap();
            let e = corrupt_load(tmp.path());
            assert!(e.message.contains("snapshot.bin"), "{}", e.message);
        });
    }

    fn compacted(dir: &Path, seq: u64, body: &[u8]) {
        let mut s = DocStore::open(dir).unwrap();
        append_range(&mut s, 1..=seq);
        s.compact(seq, body).unwrap();
    }

    fn unsealed(seq: u64, body: &[u8]) -> Vec<u8> {
        [MAGIC.as_slice(), &seq.to_le_bytes(), body].concat()
    }

    fn marker_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.starts_with("sealed-"))
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_flipped_bit_anywhere_in_a_sealed_snapshot_is_corrupt() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join(SNAPSHOT);
        compacted(tmp.path(), 5, b"a snapshot body");
        let good = fs::read(&path).unwrap();
        let mut bytes = good.clone();
        bytes[14] ^= 0x01;
        fs::write(&path, &bytes).unwrap();
        assert_eq!(
            corrupt_load(tmp.path()).message,
            format!("{}: snapshot fails its checksum", path.display())
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
        (0..good.len()).for_each(|at| {
            let mut bytes = good.clone();
            bytes[at] ^= 0x01;
            fs::write(&path, &bytes).unwrap();
            corrupt_load(tmp.path());
        });
        fs::write(&path, &good).unwrap();
        let l = DocStore::open(tmp.path()).unwrap().load().unwrap();
        assert_eq!(
            (l.snapshot_seq, l.snapshot),
            (5, b"a snapshot body".to_vec())
        );
    }

    #[test]
    fn a_sealed_snapshot_with_a_zeroed_tail_is_corrupt() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join(SNAPSHOT);
        compacted(tmp.path(), 5, &[7; 500]);
        let mut bytes = fs::read(&path).unwrap();
        let at = bytes.len() - 64;
        bytes[at..].fill(0);
        fs::write(&path, &bytes).unwrap();
        let lost = format!("{}: snapshot has lost its checksum", path.display());
        assert_eq!(corrupt_load(tmp.path()).message, lost);
        bytes[4..12].copy_from_slice(&2u64.to_le_bytes());
        fs::write(&path, &bytes).unwrap();
        assert_eq!(corrupt_load(tmp.path()).message, lost);
    }

    #[test]
    fn a_snapshot_of_an_older_build_loads_and_is_sealed_at_the_next_compaction() {
        let tmp = TempDir::new().unwrap();
        let path = tmp.path().join(SNAPSHOT);
        fs::write(&path, unsealed(3, b"old")).unwrap();
        let mut s = DocStore::open(tmp.path()).unwrap();
        let l = s.load().unwrap();
        assert_eq!((l.snapshot_seq, l.snapshot), (3, b"old".to_vec()));
        assert_eq!(fs::read(&path).unwrap(), unsealed(3, b"old"));
        s.append(4, &payload(4)).unwrap();
        s.compact(4, b"new").unwrap();
        let mut want = [unsealed(4, b"new").as_slice(), b"WBSCRC32"].concat();
        let crc = crc32fast::hash(&want);
        want.extend_from_slice(&crc.to_le_bytes());
        assert_eq!(fs::read(&path).unwrap(), want);
        assert_eq!(marker_names(tmp.path()), ["sealed-4"]);
        let l = s.load().unwrap();
        assert_eq!((l.snapshot_seq, l.snapshot), (4, b"new".to_vec()));
    }

    #[test]
    fn a_later_snapshot_written_by_an_older_build_loads() {
        let tmp = TempDir::new().unwrap();
        compacted(tmp.path(), 5, b"sealed");
        assert_eq!(marker_names(tmp.path()), ["sealed-5"]);
        fs::write(tmp.path().join(SNAPSHOT), unsealed(9, b"older build")).unwrap();
        let l = DocStore::open(tmp.path()).unwrap().load().unwrap();
        assert_eq!((l.snapshot_seq, l.snapshot), (9, b"older build".to_vec()));
    }

    #[test]
    fn only_the_newest_marker_stays() {
        let tmp = TempDir::new().unwrap();
        let mut s = DocStore::open(tmp.path()).unwrap();
        append_range(&mut s, 1..=5);
        s.compact(3, b"S").unwrap();
        s.compact(5, b"T").unwrap();
        assert_eq!(marker_names(tmp.path()), ["sealed-5"]);
        s.compact(5, b"U").unwrap();
        assert_eq!(marker_names(tmp.path()), ["sealed-5"]);
        assert_eq!(s.load().unwrap().snapshot, b"U".to_vec());
    }

    #[test]
    fn an_empty_snapshot_has_no_seal_and_no_marker() {
        let tmp = TempDir::new().unwrap();
        compacted(tmp.path(), 5, b"S");
        let mut s = DocStore::open(tmp.path()).unwrap();
        s.compact(5, b"").unwrap();
        assert_eq!(
            fs::read(tmp.path().join(SNAPSHOT)).unwrap(),
            unsealed(5, b"")
        );
        assert_eq!(marker_names(tmp.path()), Vec::<String>::new());
        let l = s.load().unwrap();
        assert_eq!((l.snapshot_seq, l.snapshot), (5, Vec::new()));
    }

    #[test]
    fn a_kill_between_the_rename_and_the_marker_loses_nothing() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        spawn_child("compact", dir, SEGMENT_MAX_BYTES, "before-marker", || {});
        assert_eq!(marker_names(dir), Vec::<String>::new());
        let mut s = DocStore::open(dir).unwrap();
        let l = s.load().unwrap();
        assert_eq!(seqs(&l), (16..=20).collect::<Vec<_>>());
        assert_eq!((l.snapshot_seq, l.snapshot), (15, snapshot_body(1..=15)));
        s.compact(20, &snapshot_body(1..=20)).unwrap();
        assert_eq!(marker_names(dir), ["sealed-20"]);
    }

    #[test]
    fn seq_must_increase_across_segments() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("seg-1.log"), raw_records([1, 2])).unwrap();
        fs::write(tmp.path().join("seg-2.log"), raw_records([2])).unwrap();
        let e = corrupt_load(tmp.path());
        assert!(e.message.contains("seg-2.log"), "{}", e.message);
        assert!(e.message.contains("seq 2, not after 2"), "{}", e.message);
    }

    #[test]
    fn short_record_in_earlier_segment_is_corrupt() {
        let tmp = TempDir::new().unwrap();
        let mut first = raw_records([1, 2]);
        first.extend_from_slice(&raw_records([3])[..10]);
        fs::write(tmp.path().join("seg-1.log"), &first).unwrap();
        fs::write(tmp.path().join("seg-5.log"), raw_records([5])).unwrap();
        let e = corrupt_load(tmp.path());
        assert!(e.message.contains("seg-1.log"), "{}", e.message);
        assert!(
            e.message.contains("offset 36 is cut short"),
            "{}",
            e.message
        );
        assert_eq!(fs::read(tmp.path().join("seg-1.log")).unwrap(), first);
        assert_eq!(torn_names(tmp.path()), Vec::<String>::new());
    }

    #[test]
    fn list_refuses_unknown_folders() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        store.doc("ab12").unwrap();
        fs::create_dir(docs.join("ab12.bad-123")).unwrap();
        fs::write(docs.join("stray.txt"), b"").unwrap();
        fs::write(docs.join(".DS_Store"), b"").unwrap();
        assert_eq!(store.list().unwrap(), ["ab12"]);
        ["ab12 (1)", "ab12.bad-", "ab12.bad-12x", "a b.bad-1"]
            .iter()
            .for_each(|name| {
                fs::create_dir(docs.join(name)).unwrap();
                let e = store.list().unwrap_err();
                assert_eq!(
                    e,
                    CommandError::new("store.foreign", docs.join(name).display().to_string())
                );
                fs::remove_dir(docs.join(name)).unwrap();
            });
        assert_eq!(store.list().unwrap(), ["ab12"]);
    }

    #[test]
    fn set_aside_names_the_second() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("P").unwrap().lock().unwrap(), 1..=2);
        store.doc("Q").unwrap();
        let before = fs::read(docs.join("P").join("seg-1.log")).unwrap();
        store.set_aside("P", 1_700_000_000).unwrap();
        assert!(docs.join("P.bad-1700000000").is_dir());
        assert!(!docs.join("P").exists());
        assert_eq!(
            fs::read(docs.join("P.bad-1700000000").join("seg-1.log")).unwrap(),
            before
        );
        assert_eq!(store.list().unwrap(), ["Q"]);

        store.doc("P").unwrap();
        let e = store.set_aside("P", 1_700_000_000).unwrap_err();
        assert_eq!(e.code, "store.io");
        assert!(
            e.message.ends_with(&format!(
                "{} already exists",
                docs.join("P.bad-1700000000").display()
            )),
            "{}",
            e.message
        );
        assert!(docs.join("P").is_dir());
        assert_eq!(store.list().unwrap(), ["P", "Q"]);

        assert_eq!(
            store.set_aside("R", 1_700_000_000).unwrap_err(),
            CommandError::new("store.io", "no document R")
        );
        assert_eq!(store.set_aside("a b", 1).unwrap_err().code, "store.io");
        let l = store.doc("P").unwrap().lock().unwrap().load().unwrap();
        assert_eq!(l.last_seq, 0);
    }

    #[test]
    fn set_aside_keeps_the_entry_when_a_check_fails() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("P").unwrap().lock().unwrap(), 1..=2);
        let entry = Arc::downgrade(store.table().unwrap().get("P").unwrap());
        fs::create_dir(docs.join("P.bad-1700000000")).unwrap();
        let e = store.set_aside("P", 1_700_000_000).unwrap_err();
        assert_eq!(e.code, "store.io");
        assert!(e.message.ends_with("already exists"), "{}", e.message);
        let kept = entry.upgrade().expect("the table entry was dropped");
        assert!(Arc::ptr_eq(&store.doc("P").unwrap(), &kept));
        drop(kept);
        store
            .doc("P")
            .unwrap()
            .lock()
            .unwrap()
            .append(3, &payload(3))
            .unwrap();
        assert_eq!(
            seqs(&store.doc("P").unwrap().lock().unwrap().load().unwrap()),
            [1, 2, 3]
        );
        store.set_aside("P", 1_700_000_001).unwrap();
        assert!(docs.join("P.bad-1700000001").join("seg-1.log").is_file());
        assert!(!store.table().unwrap().contains_key("P"));
    }

    #[test]
    fn set_aside_refuses_a_doc_in_use() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        let held = store.doc("P").unwrap();
        append_range(&mut held.lock().unwrap(), 1..=2);
        assert_eq!(
            store.set_aside("P", 1_700_000_000).unwrap_err(),
            CommandError::new(
                "store.locked",
                "Plan P is still being saved in this window; try again."
            )
        );
        assert!(docs.join("P").is_dir());
        assert!(!docs.join("P.bad-1700000000").exists());
        assert!(Arc::ptr_eq(&store.doc("P").unwrap(), &held));
        drop(held);
        store.set_aside("P", 1_700_000_000).unwrap();
        assert!(docs.join("P.bad-1700000000").is_dir());
        assert!(!docs.join("P").exists());
    }

    #[test]
    fn delete_removes_the_plan_and_its_set_aside_copies() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("P").unwrap().lock().unwrap(), 1..=2);
        append_range(&mut store.doc("Q").unwrap().lock().unwrap(), 1..=1);
        fs::create_dir(docs.join("P.bad-1")).unwrap();
        fs::write(docs.join("P.bad-1").join("seg-1.log"), b"old").unwrap();
        fs::create_dir(docs.join("P.bad-1700000000")).unwrap();
        fs::create_dir(docs.join("Q.bad-1")).unwrap();
        store.delete("P").unwrap();
        let mut left: Vec<String> = fs::read_dir(&docs)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(left, ["Q", "Q.bad-1"]);
        assert_eq!(store.list().unwrap(), ["Q"]);
        assert!(!store.table().unwrap().contains_key("P"));
        assert_eq!(
            seqs(&store.doc("Q").unwrap().lock().unwrap().load().unwrap()),
            [1]
        );
        let reopened = store.doc("P").unwrap().lock().unwrap().load().unwrap();
        assert_eq!(reopened.last_seq, 0);
    }

    #[test]
    fn delete_of_a_missing_plan_still_removes_its_copies() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        assert_eq!(store.delete("P"), Ok(()));
        fs::create_dir_all(docs.join("P.bad-1")).unwrap();
        assert_eq!(store.delete("P"), Ok(()));
        assert!(!docs.join("P.bad-1").exists());
        assert_eq!(store.delete("P"), Ok(()));
        assert_eq!(store.delete("a b").unwrap_err().code, "store.io");
    }

    #[test]
    fn delete_of_a_held_plan_whose_folder_went_missing_is_ok() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("P").unwrap().lock().unwrap(), 1..=2);
        fs::create_dir(docs.join("P.bad-1")).unwrap();
        fs::remove_dir_all(docs.join("P")).unwrap();
        assert_eq!(store.delete("P"), Ok(()));
        assert!(!docs.join("P.bad-1").exists());
        assert!(!store.table().unwrap().contains_key("P"));
        assert_eq!(store.delete("P"), Ok(()));
    }

    #[test]
    fn delete_refuses_a_doc_in_use() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        let held = store.doc("P").unwrap();
        append_range(&mut held.lock().unwrap(), 1..=2);
        assert_eq!(
            store.delete("P").unwrap_err(),
            CommandError::new(
                "store.locked",
                "Plan P is still being saved in this window; try again."
            )
        );
        assert!(docs.join("P").join("seg-1.log").is_file());
        assert!(Arc::ptr_eq(&store.doc("P").unwrap(), &held));
        drop(held);
        store.delete("P").unwrap();
        assert!(!docs.join("P").exists());
    }

    #[cfg(unix)]
    #[test]
    fn delete_forgets_the_plan_when_a_copy_cannot_be_removed() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("P").unwrap().lock().unwrap(), 1..=2);
        let entry = Arc::downgrade(store.table().unwrap().get("P").unwrap());
        let gone = docs.join("P.bad-1");
        fs::create_dir(&gone).unwrap();
        let copy = docs.join("P.bad-2");
        fs::create_dir(&copy).unwrap();
        fs::write(copy.join("seg-1.log"), b"old").unwrap();
        fs::set_permissions(&copy, fs::Permissions::from_mode(0o555)).unwrap();
        let e = store.delete("P").unwrap_err();
        fs::set_permissions(&copy, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(e.code, "store.io");
        assert!(
            e.message
                .starts_with(&format!("Could not remove {}: ", copy.display())),
            "{}",
            e.message
        );
        assert!(
            e.message.ends_with(&format!(
                ". Removed {}. {} is partly removed or untouched. Still on disk: {}.",
                gone.display(),
                copy.display(),
                docs.join("P").display()
            )),
            "{}",
            e.message
        );
        assert!(!gone.exists());
        assert!(docs.join("P").join("seg-1.log").is_file());
        assert!(entry.upgrade().is_none(), "the cached entry was kept");
        assert!(!store.table().unwrap().contains_key("P"));
        assert_eq!(
            seqs(&store.doc("P").unwrap().lock().unwrap().load().unwrap()),
            [1, 2]
        );
        store.delete("P").unwrap();
        assert!(!docs.join("P").exists());
        assert!(!copy.exists());
    }

    #[cfg(unix)]
    #[test]
    fn delete_forgets_the_plan_when_its_folder_cannot_be_removed() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("P").unwrap().lock().unwrap(), 1..=2);
        let entry = Arc::downgrade(store.table().unwrap().get("P").unwrap());
        let copy = docs.join("P.bad-1");
        fs::create_dir(&copy).unwrap();
        let dir = docs.join("P");
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
        let e = store.delete("P").unwrap_err();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(e.code, "store.io");
        assert!(
            e.message
                .starts_with(&format!("Could not remove {}: ", dir.display())),
            "{}",
            e.message
        );
        assert!(
            e.message.ends_with(&format!(
                ". Removed {}. {} is partly removed or untouched.",
                copy.display(),
                dir.display()
            )),
            "{}",
            e.message
        );
        assert!(!e.message.contains("Still on disk"), "{}", e.message);
        assert!(!copy.exists());
        assert!(entry.upgrade().is_none(), "the cached entry was kept");
        fs::remove_file(dir.join("seg-1.log")).unwrap();
        assert_eq!(
            store
                .doc("P")
                .unwrap()
                .lock()
                .unwrap()
                .append(3, &payload(3))
                .unwrap_err(),
            CommandError::new("store.seq", "seq 3 into an empty document")
        );
        store.delete("P").unwrap();
        assert!(!dir.exists());
    }

    #[test]
    fn delete_refuses_a_file_in_place_of_the_plan_folder() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        fs::create_dir_all(docs.join("P.bad-1")).unwrap();
        fs::write(docs.join("P"), b"not a plan").unwrap();
        let store = Store::new(docs.clone());
        assert_eq!(
            store.delete("P").unwrap_err(),
            CommandError::new(
                "store.io",
                format!("{} is not a plan folder", docs.join("P").display())
            )
        );
        assert_eq!(fs::read(docs.join("P")).unwrap(), b"not a plan");
        assert!(docs.join("P.bad-1").is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn delete_names_the_cause_when_the_root_cannot_be_searched() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        append_range(
            &mut Store::new(docs.clone()).doc("P").unwrap().lock().unwrap(),
            1..=2,
        );
        let store = Store::new(docs.clone());
        let dir = docs.join("P");
        let root = {
            use std::os::unix::fs::MetadataExt;
            fs::metadata(tmp.path()).unwrap().uid() == 0
        };
        fs::set_permissions(&docs, fs::Permissions::from_mode(0o600)).unwrap();
        let e = store.delete("P");
        fs::set_permissions(&docs, fs::Permissions::from_mode(0o755)).unwrap();
        if !root {
            let e = e.unwrap_err();
            assert_eq!(e.code, "store.io");
            assert!(
                e.message
                    .starts_with(&format!("Could not read {}: ", dir.display())),
                "{}",
                e.message
            );
            assert!(e.message.contains("Permission denied"), "{}", e.message);
            assert!(dir.join("seg-1.log").is_file());
            assert_eq!(
                seqs(&store.doc("P").unwrap().lock().unwrap().load().unwrap()),
                [1, 2]
            );
        }
        store.delete("P").unwrap();
        assert!(!dir.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_delete_syncs_the_root_and_appends_a_sync_failure() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("P").unwrap().lock().unwrap(), 1..=2);
        let copy = docs.join("P.bad-1");
        fs::create_dir(&copy).unwrap();
        fs::write(copy.join("seg-1.log"), b"old").unwrap();
        fs::set_permissions(&copy, fs::Permissions::from_mode(0o555)).unwrap();
        store.fail_next_sync.store(true, Ordering::SeqCst);
        let e = store.delete("P").unwrap_err();
        fs::set_permissions(&copy, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(e.code, "store.io");
        assert!(
            e.message.ends_with(&format!(
                ". Nothing was removed. {} is partly removed or untouched. Still on disk: {}. Could not sync the directory {}: injected sync fault",
                copy.display(),
                docs.join("P").display(),
                docs.display()
            )),
            "{}",
            e.message
        );
        assert!(!store.fail_next_sync.load(Ordering::SeqCst));
    }

    #[test]
    fn a_sync_failure_after_removing_the_whole_plan_names_every_removed_target() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("P").unwrap().lock().unwrap(), 1..=2);
        fs::create_dir(docs.join("P.bad-1")).unwrap();
        store.fail_next_sync.store(true, Ordering::SeqCst);
        assert_eq!(
            store.delete("P").unwrap_err(),
            CommandError::new(
                "store.unsynced",
                format!(
                    "Removed {}, {}. Could not sync the directory {}: injected sync fault",
                    docs.join("P.bad-1").display(),
                    docs.join("P").display(),
                    docs.display()
                )
            )
        );
        assert!(!docs.join("P").exists());
        assert!(!docs.join("P.bad-1").exists());
        assert!(!store.table().unwrap().contains_key("P"));
    }

    #[test]
    fn delete_with_nothing_to_remove_does_not_sync_the_root() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        fs::create_dir_all(docs.join("Q.bad-1")).unwrap();
        let store = Store::new(docs.clone());
        store.fail_next_sync.store(true, Ordering::SeqCst);
        assert_eq!(store.delete("P"), Ok(()));
        assert!(store.fail_next_sync.load(Ordering::SeqCst));
        assert!(docs.join("Q.bad-1").is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn delete_refuses_a_symlink_in_place_of_the_plan_folder() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let elsewhere = tmp.path().join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        fs::write(elsewhere.join("seg-1.log"), b"keep").unwrap();
        fs::create_dir_all(docs.join("P.bad-1")).unwrap();
        std::os::unix::fs::symlink(&elsewhere, docs.join("P")).unwrap();
        let store = Store::new(docs.clone());
        assert_eq!(
            store.delete("P").unwrap_err(),
            CommandError::new(
                "store.io",
                format!("{} is not a plan folder", docs.join("P").display())
            )
        );
        assert_eq!(fs::read_link(docs.join("P")).unwrap(), elsewhere);
        assert_eq!(fs::read(elsewhere.join("seg-1.log")).unwrap(), b"keep");
        assert!(docs.join("P.bad-1").is_dir());
    }

    #[test]
    fn a_sync_failure_after_removing_only_copies_says_they_were_removed() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        fs::create_dir_all(docs.join("P.bad-1")).unwrap();
        fs::create_dir_all(docs.join("P.bad-2")).unwrap();
        let store = Store::new(docs.clone());
        store.fail_next_sync.store(true, Ordering::SeqCst);
        assert_eq!(
            store.delete("P").unwrap_err(),
            CommandError::new(
                "store.unsynced",
                format!(
                    "Removed {}, {}. Could not sync the directory {}: injected sync fault",
                    docs.join("P.bad-1").display(),
                    docs.join("P.bad-2").display(),
                    docs.display()
                )
            )
        );
        assert!(!docs.join("P.bad-1").exists());
        assert!(!docs.join("P.bad-2").exists());
    }

    #[test]
    fn delete_of_a_plan_never_opened_in_this_store_removes_it() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        append_range(
            &mut Store::new(docs.clone()).doc("P").unwrap().lock().unwrap(),
            1..=2,
        );
        fs::create_dir(docs.join("P.bad-1")).unwrap();
        let store = Store::new(docs.clone());
        assert!(!store.table().unwrap().contains_key("P"));
        store.delete("P").unwrap();
        assert!(!docs.join("P").exists());
        assert!(!docs.join("P.bad-1").exists());
        assert_eq!(store.list().unwrap(), Vec::<String>::new());
    }

    #[test]
    fn delete_refuses_the_plan_lists() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        append_range(&mut store.doc("local").unwrap().lock().unwrap(), 1..=1);
        append_range(
            &mut store.doc("ix-sp000000000").unwrap().lock().unwrap(),
            1..=1,
        );
        assert_eq!(
            store.delete("local").unwrap_err(),
            CommandError::new("store.not_a_plan", NOT_A_PLAN)
        );
        assert_eq!(
            store.delete("ix-sp000000000").unwrap_err(),
            CommandError::new("store.not_a_plan", NOT_A_PLAN)
        );
        assert!(docs.join("local").join("seg-1.log").is_file());
        assert!(docs.join("ix-sp000000000").join("seg-1.log").is_file());
        assert_eq!(store.list().unwrap(), ["ix-sp000000000", "local"]);
    }

    #[test]
    fn delete_refuses_locked() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        let dir = docs.join("P");
        spawn_child("hold", &dir, SEGMENT_MAX_BYTES, "", || {
            assert_eq!(
                store.delete("P").unwrap_err(),
                CommandError::new("store.locked", PLAN_LOCKED)
            );
            assert!(dir.is_dir());
        });
        assert!(dir.is_dir());
    }

    #[test]
    fn set_aside_refuses_locked() {
        let tmp = TempDir::new().unwrap();
        let docs = tmp.path().join("docs");
        let store = Store::new(docs.clone());
        [("P", PLAN_LOCKED), ("local", PLAN_LIST_LOCKED)]
            .iter()
            .for_each(|(id, message)| {
                let dir = docs.join(id);
                spawn_child("hold", &dir, SEGMENT_MAX_BYTES, "", || {
                    assert_eq!(
                        store.set_aside(id, 1_700_000_000).unwrap_err(),
                        CommandError::new("store.locked", *message)
                    );
                    assert!(dir.is_dir());
                });
                assert!(dir.is_dir());
                assert!(!docs.join(format!("{id}.bad-1700000000")).exists());
            });
    }

    fn snapshot_body(seqs: std::ops::RangeInclusive<u64>) -> Vec<u8> {
        seqs.map(|q| format!("u{q}"))
            .collect::<Vec<_>>()
            .join("\n")
            .into_bytes()
    }

    fn park_forever() -> ! {
        loop {
            std::thread::park();
        }
    }

    fn env(name: &str) -> String {
        std::env::var(name).unwrap_or_else(|e| panic!("{name}: {e}"))
    }

    #[test]
    #[ignore]
    fn child_main() {
        let mode = match std::env::var("WEBBOARD_STORE_CHILD") {
            Err(std::env::VarError::NotPresent) => return,
            other => other.unwrap(),
        };
        let dir = PathBuf::from(env("WEBBOARD_STORE_DIR"));
        let max: u64 = env("WEBBOARD_STORE_SEGMENT_MAX").parse().unwrap();
        let point = env("WEBBOARD_STORE_PAUSE");
        std::env::remove_var("WEBBOARD_STORE_PAUSE");
        let arm = || std::env::set_var("WEBBOARD_STORE_PAUSE", &point);
        let mut s = DocStore::open_with(&dir, max).unwrap();
        let ack = |s: &mut DocStore, seq: u64| {
            s.append(seq, &payload(seq)).unwrap();
            println!("ack {seq}");
        };
        match mode.as_str() {
            "hold" => {
                fs::write(dir.join("paused"), b"").unwrap();
                park_forever();
            }
            "compact" => {
                (1..=20).for_each(|seq| ack(&mut s, seq));
                arm();
                s.compact(15, &snapshot_body(1..=15)).unwrap();
            }
            "append" => {
                (1..=10).for_each(|seq| ack(&mut s, seq));
                arm();
                ack(&mut s, 11);
            }
            "roll" => {
                (1..=9).for_each(|seq| ack(&mut s, seq));
                arm();
                ack(&mut s, 10);
            }
            other => panic!("unknown child mode {other}"),
        }
    }

    fn spawn_child(
        mode: &str,
        dir: &Path,
        max: u64,
        point: &str,
        while_paused: impl FnOnce(),
    ) -> String {
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "store::tests::child_main",
                "--include-ignored",
                "--nocapture",
            ])
            .env("WEBBOARD_STORE_CHILD", mode)
            .env("WEBBOARD_STORE_DIR", dir)
            .env("WEBBOARD_STORE_SEGMENT_MAX", max.to_string())
            .env("WEBBOARD_STORE_PAUSE", point)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let marker = dir.join("paused");
        let start = Instant::now();
        while !marker.exists() {
            let exited = child
                .try_wait()
                .unwrap_or_else(|e| panic!("child {mode}: try_wait failed: {e}"))
                .is_some();
            if exited || start.elapsed() > Duration::from_secs(10) {
                let out = stop_child(child, mode);
                panic!(
                    "child {mode} did not pause within 10 s ({}): {}",
                    out.status,
                    String::from_utf8_lossy(&out.stderr)
                );
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        let checked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(while_paused));
        let out = stop_child(child, mode);
        if let Err(p) = checked {
            std::panic::resume_unwind(p);
        }
        String::from_utf8(out.stdout).unwrap()
    }

    fn stop_child(mut child: std::process::Child, mode: &str) -> std::process::Output {
        let running = child
            .try_wait()
            .unwrap_or_else(|e| panic!("child {mode}: try_wait failed: {e}"))
            .is_none();
        let killed = if running { child.kill() } else { Ok(()) };
        let out = child
            .wait_with_output()
            .unwrap_or_else(|e| panic!("child {mode}: wait failed: {e}"));
        if let Err(e) = killed {
            panic!(
                "child {mode}: kill failed: {e} ({}): {}",
                out.status,
                String::from_utf8_lossy(&out.stderr)
            );
        }
        out
    }

    fn acks(stdout: &str) -> BTreeSet<u64> {
        stdout
            .lines()
            .filter_map(|l| l.strip_prefix("ack "))
            .map(|n| n.parse().unwrap())
            .collect()
    }

    #[test]
    fn kill_after_rename_loses_nothing() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let acked = acks(&spawn_child("compact", dir, 64, "after-rename", || {}));
        assert_eq!(acked, (1..=20).collect());
        assert!(dir.join("seg-13.log").exists(), "{:?}", seg_names(dir));
        let mut s = DocStore::open_with(dir, 64).unwrap();
        let l = s.load().unwrap();
        assert!(!l.torn);
        assert_eq!(l.snapshot_seq, 15);
        assert_eq!(seqs(&l), (16..=20).collect::<Vec<_>>());
        let snapshot = String::from_utf8(l.snapshot.clone()).unwrap();
        let mut seen: Vec<String> = snapshot
            .lines()
            .map(str::to_string)
            .chain(
                l.records
                    .iter()
                    .map(|(_, b)| String::from_utf8(b.clone()).unwrap()),
            )
            .collect();
        seen.sort();
        let unique: BTreeSet<String> = seen.iter().cloned().collect();
        assert_eq!(seen.len(), unique.len(), "duplicates in {seen:?}");
        assert_eq!(
            unique,
            acked
                .iter()
                .map(|q| format!("u{q}"))
                .collect::<BTreeSet<_>>()
        );
        s.compact(20, &snapshot_body(1..=20)).unwrap();
        assert_eq!(seg_names(dir), Vec::<String>::new());
    }

    #[test]
    fn kill_mid_append_flags_torn() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let acked = acks(&spawn_child(
            "append",
            dir,
            SEGMENT_MAX_BYTES,
            "append-mid",
            || {},
        ));
        assert_eq!(acked, (1..=10).collect());
        {
            let mut s = DocStore::open(dir).unwrap();
            let l = s.load().unwrap();
            assert!(l.torn);
            assert_eq!(seqs(&l), (1..=10).collect::<Vec<_>>());
            s.append(11, &payload(11)).unwrap();
        }
        let l = DocStore::open(dir).unwrap().load().unwrap();
        assert!(!l.torn);
        assert_eq!(
            l.records,
            (1..=11).map(|q| (q, payload(q))).collect::<Vec<_>>()
        );
    }

    #[test]
    fn kill_mid_roll_keeps_acked_records() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let acked = acks(&spawn_child("roll", dir, 54, "append-mid", || {}));
        assert_eq!(acked, (1..=9).collect());
        assert_eq!(
            seg_names(dir),
            ["seg-1.log", "seg-10.log", "seg-4.log", "seg-7.log"]
        );
        let before: Vec<Vec<u8>> = ["seg-1.log", "seg-4.log", "seg-7.log"]
            .iter()
            .map(|n| fs::read(dir.join(n)).unwrap())
            .collect();
        {
            let mut s = DocStore::open_with(dir, 54).unwrap();
            let l = s.load().unwrap();
            assert!(l.torn);
            assert_eq!(seqs(&l), (1..=9).collect::<Vec<_>>());
        }
        assert_eq!(seg_names(dir), ["seg-1.log", "seg-4.log", "seg-7.log"]);
        assert_eq!(torn_names(dir), ["seg-10.log.torn-0"]);
        assert_eq!(
            fs::read(dir.join("seg-10.log.torn-0")).unwrap(),
            raw_records([10])[..HEADER + 1]
        );
        let mut s = DocStore::open_with(dir, 54).unwrap();
        assert!(!s.load().unwrap().torn);
        s.fail_next_append = true;
        assert_eq!(s.append(10, &payload(10)).unwrap_err().code, "store.io");
        append_range(&mut s, 10..=11);
        let after: Vec<Vec<u8>> = ["seg-1.log", "seg-4.log", "seg-7.log"]
            .iter()
            .map(|n| fs::read(dir.join(n)).unwrap())
            .collect();
        assert_eq!(after, before);
        assert_eq!(
            seg_names(dir),
            ["seg-1.log", "seg-10.log", "seg-4.log", "seg-7.log"]
        );
        drop(s);
        let l = DocStore::open_with(dir, 54).unwrap().load().unwrap();
        assert!(!l.torn);
        assert_eq!(
            l.records,
            (1..=11).map(|q| (q, payload(q))).collect::<Vec<_>>()
        );
    }

    fn hold_lock(dir: &Path, for_ms: u64) -> std::thread::JoinHandle<()> {
        fs::create_dir_all(dir).unwrap();
        let held = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.join(LOCK))
            .unwrap();
        held.try_lock().unwrap();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(for_ms));
            drop(held);
        })
    }

    #[test]
    fn a_lock_held_briefly_is_waited_out() {
        let tmp = TempDir::new().unwrap();
        let doc = tmp.path().join("P");
        let holder = hold_lock(&doc, 100);
        let start = Instant::now();
        DocStore::open(&doc).unwrap();
        assert!(start.elapsed() >= Duration::from_millis(100));
        holder.join().unwrap();
        let other = tmp.path().join("Q");
        let holder = hold_lock(&other, 100);
        lock_dir(&other, "Q").unwrap();
        holder.join().unwrap();
    }

    #[test]
    fn a_lock_held_longer_than_the_wait_is_locked() {
        let tmp = TempDir::new().unwrap();
        let doc = tmp.path().join("P");
        let holder = hold_lock(&doc, 1500);
        let start = Instant::now();
        let Err(e) = DocStore::open(&doc) else {
            panic!("opened a store whose lock is held");
        };
        let waited = start.elapsed();
        assert_eq!(e, locked_error("P"));
        assert!(waited >= LOCK_WAIT, "{waited:?}");
        assert!(waited < Duration::from_millis(1500), "{waited:?}");
        let start = Instant::now();
        assert_eq!(lock_dir(&doc, "P").unwrap_err(), locked_error("P"));
        assert!(start.elapsed() >= LOCK_WAIT);
        holder.join().unwrap();
    }

    #[test]
    fn kill_holder_releases_lock() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("P");
        spawn_child("hold", &dir, SEGMENT_MAX_BYTES, "", || {
            assert_eq!(DocStore::open(&dir).unwrap_err().code, "store.locked");
        });
        let start = Instant::now();
        while let Err(e) = DocStore::open(&dir) {
            assert!(
                start.elapsed() < Duration::from_secs(2),
                "still locked after 2 s: {e:?}"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn locked_message_by_doc() {
        let tmp = TempDir::new().unwrap();
        [
            ("local", PLAN_LIST_LOCKED),
            ("ix-sp000000000", PLAN_LIST_LOCKED),
            ("P", PLAN_LOCKED),
        ]
        .iter()
        .for_each(|(name, message)| {
            let dir = tmp.path().join("docs").join(name);
            spawn_child("hold", &dir, SEGMENT_MAX_BYTES, "", || {
                assert_eq!(
                    DocStore::open(&dir).unwrap_err(),
                    CommandError::new("store.locked", *message)
                );
            });
        });
        assert_eq!(
            PLAN_LIST_LOCKED,
            "The plan list is open in another WebBoard process; close it there first."
        );
        assert_eq!(
            PLAN_LOCKED,
            "This plan is open in another WebBoard process; close it there first."
        );
    }
}
