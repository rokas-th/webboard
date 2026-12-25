import { useEffect, useRef, useState } from "react";
import type { RegionRef, Tuning } from "../../domain/calendar";
import { fmtFull, isCalendarDate, type IsoDate } from "../../domain/dates";
import { AppError, call } from "../../services/ipc";
import { T } from "../../text";
import type { Division } from "../../text/en/calendar";
import { toast } from "../../design/ui/Toast";
import { useDateStyle } from "../DeviceProvider";
import { errorSaid } from "../../services/errorSaid";
import { SaidText } from "../common/SaidText";
import type { Said } from "../../services/appError";

const TEXT = T.calendar.region;

type Source = "none" | RegionRef["src"];

interface Country {
  code: string;
  name: string;
  src: string;
}

interface Subdivision {
  code: string;
  name: string;
  children: readonly Subdivision[];
}

interface IcsEvent {
  date: IsoDate;
  name: string;
}

type Load<T> = { k: "loading" } | { k: "ok"; value: T } | { k: "failed"; said: Said };

const SOURCES: readonly Source[] = ["none", "openholidays", "govuk", "opm", "ics"];

const DIVISIONS: readonly Division[] = ["england-and-wales", "scotland", "northern-ireland"];

const WHOLE = "*";

export const divisionOf = (v: string): Division | null => {
  if (v === "") return null;
  const found = DIVISIONS.find((d) => d === v);
  if (found === undefined) throw new Error(`No GOV.UK division ${v}`);
  return found;
};

const sourceOf = (v: string): Source => {
  const found = SOURCES.find((s) => s === v);
  if (found === undefined) throw new Error(`No holiday source ${v}`);
  return found;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const shape = (cmd: string): AppError => new AppError("ipc.shape", `${cmd} answered an unexpected shape`);

const isCountry = (v: unknown): v is Country => isRecord(v) && typeof v.code === "string" && typeof v.name === "string" && typeof v.src === "string";

const isSubdivision = (v: unknown): v is Subdivision =>
  isRecord(v) && typeof v.code === "string" && typeof v.name === "string" && Array.isArray(v.children) && v.children.every(isSubdivision);

const isEvent = (v: unknown): v is IcsEvent => isRecord(v) && typeof v.date === "string" && isCalendarDate(v.date) && typeof v.name === "string";

const listOf = <T,>(cmd: string, raw: unknown, check: (v: unknown) => v is T): T[] => {
  if (!Array.isArray(raw) || !raw.every(check)) throw shape(cmd);
  return raw;
};

const fetchCountries = async (): Promise<Country[]> =>
  listOf("holidays_countries", await call<unknown>("holidays_countries"), isCountry).filter((c) => c.src === "openholidays");

const fetchSubdivisions = async (country: string): Promise<Subdivision[]> =>
  listOf("holidays_subdivisions", await call<unknown>("holidays_subdivisions", { country }), isSubdivision);

const fetchIcs = async (url: string): Promise<IcsEvent[]> => listOf("holidays_ics_preview", await call<unknown>("holidays_ics_preview", { url }), isEvent);

const flatten = (list: readonly Subdivision[], depth: number): { code: string; label: string }[] =>
  list.flatMap((s) => [{ code: s.code, label: `${"  ".repeat(depth)}${s.name}` }, ...flatten(s.children, depth + 1)]);

const webAddress = (link: string): URL | null => {
  try {
    return new URL(link);
  } catch (e) {
    if (e instanceof TypeError) return null;
    throw e;
  }
};

export const consumerHost = (address: URL): boolean => {
  const host = address.hostname.toLowerCase();
  return host === "calendar.google.com" || host.endsWith(".icloud.com");
};

function useLoad<T>(key: string | null, fetch: (key: string) => Promise<T>): { state: Load<T> | null; retry(): void } {
  const [attempt, setAttempt] = useState(0);
  const [got, setGot] = useState<{ key: string; attempt: number; state: Load<T> } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    fetch(key).then(
      (value) => {
        if (live) setGot({ key, attempt, state: { k: "ok", value } });
      },
      (e: unknown) => {
        if (live) setGot({ key, attempt, state: { k: "failed", said: errorSaid(e) } });
        if (!(e instanceof AppError)) throw e;
      },
    );
    return () => {
      live = false;
    };
  }, [key, attempt, fetch]);
  const state: Load<T> | null = key === null ? null : got !== null && got.key === key && got.attempt === attempt ? got.state : { k: "loading" };
  return { state, retry: () => setAttempt((a) => a + 1) };
}

function Failed(p: { said: Said; onRetry(): void }) {
  return (
    <div className="cal-failed">
      <span className="note bad">
        <SaidText of={p.said} />
      </span>
      <button type="button" className="button-small" onClick={p.onRetry}>
        {T.calendar.retry}
      </button>
    </div>
  );
}

export function RegionPicker(p: {
  region: RegionRef | null;
  tuning: ReadonlyMap<IsoDate, Tuning>;
  onPick(r: RegionRef | null): void;
  onTune(date: IsoDate, t: Tuning | null): void;
}) {
  const style = useDateStyle();
  const [source, setSource] = useState<Source>(p.region === null ? "none" : p.region.src);
  const [country, setCountry] = useState(p.region !== null && p.region.src === "openholidays" ? p.region.country : "");
  const [url, setUrl] = useState(p.region !== null && p.region.src === "ics" ? p.region.url : "");
  const [icsName, setIcsName] = useState(p.region !== null && p.region.src === "ics" ? p.region.name : "");
  const [ics, setIcs] = useState<Load<{ events: IcsEvent[]; consumer: boolean }> | null>(null);
  const icsRequest = useRef(0);
  const countries = useLoad(source === "openholidays" ? "countries" : null, fetchCountries);
  const subdivisions = useLoad(source === "openholidays" && country !== "" ? country : null, fetchSubdivisions);
  const region = p.region;
  const onPick = p.onPick;
  const subs = subdivisions.state;
  const noSubdivisions = subs !== null && subs.k === "ok" && subs.value.length === 0;
  const picked = region !== null && region.src === "openholidays" && region.country === country ? region : null;
  const pickedCountry = picked !== null;

  useEffect(() => {
    if (noSubdivisions && !pickedCountry) onPick({ src: "openholidays", country, subdivision: null });
  }, [noSubdivisions, pickedCountry, onPick, country]);

  const pickSource = (s: Source): void => {
    setSource(s);
    if (s === "none") onPick(null);
    if (s === "opm") onPick({ src: "opm" });
  };

  const loadIcs = (): void => {
    const link = url.trim();
    const name = icsName.trim();
    const address = webAddress(link);
    if (address === null || name === "") {
      toast(TEXT.linkIncomplete, "bad");
      return;
    }
    const consumer = consumerHost(address);
    icsRequest.current += 1;
    const request = icsRequest.current;
    setIcs({ k: "loading" });
    fetchIcs(link).then(
      (events) => {
        if (icsRequest.current !== request) return;
        setIcs({ k: "ok", value: { events, consumer } });
        onPick({ src: "ics", url: link, name });
      },
      (e: unknown) => {
        if (icsRequest.current === request) setIcs({ k: "failed", said: errorSaid(e) });
        if (!(e instanceof AppError)) throw e;
      },
    );
  };

  const ticked = (consumer: boolean, date: IsoDate): boolean => {
    const t = p.tuning.get(date);
    return consumer ? t?.kind === "off" : t?.kind !== "work";
  };

  const tick = (consumer: boolean, date: IsoDate, on: boolean): void => {
    if (consumer) p.onTune(date, on ? { kind: "off" } : null);
    else p.onTune(date, on ? null : { kind: "work" });
  };

  const cs = countries.state;

  return (
    <div className="region-picker">
      <p className="region-now">{TEXT.now(region)}</p>
      <select aria-label={TEXT.source} value={source} onChange={(e) => pickSource(sourceOf(e.target.value))}>
        {SOURCES.map((s) => (
          <option key={s} value={s}>
            {TEXT.sources[s]}
          </option>
        ))}
      </select>
      {source === "openholidays" && cs !== null && cs.k === "loading" && <span className="note">{TEXT.countriesLoading}</span>}
      {source === "openholidays" && cs !== null && cs.k === "failed" && <Failed said={cs.said} onRetry={countries.retry} />}
      {source === "openholidays" && cs !== null && cs.k === "ok" && (
        <select aria-label={TEXT.country} value={country} onChange={(e) => setCountry(e.target.value)}>
          <option value="">{TEXT.countryChoose}</option>
          {cs.value.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      )}
      {source === "openholidays" && subs !== null && subs.k === "loading" && <span className="note">{TEXT.subdivisionsLoading}</span>}
      {source === "openholidays" && subs !== null && subs.k === "failed" && <Failed said={subs.said} onRetry={subdivisions.retry} />}
      {source === "openholidays" && subs !== null && subs.k === "ok" && subs.value.length > 0 && (
        <select
          aria-label={TEXT.subdivision}
          value={picked === null ? "" : (picked.subdivision ?? WHOLE)}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "") return;
            onPick({ src: "openholidays", country, subdivision: v === WHOLE ? null : v });
          }}
        >
          <option value="">{TEXT.subdivisionChoose}</option>
          <option value={WHOLE}>{TEXT.whole}</option>
          {flatten(subs.value, 0).map((s) => (
            <option key={s.code} value={s.code}>
              {s.label}
            </option>
          ))}
        </select>
      )}
      {source === "govuk" && (
        <select
          aria-label={TEXT.division}
          value={region !== null && region.src === "govuk" ? region.division : ""}
          onChange={(e) => {
            const division = divisionOf(e.target.value);
            if (division !== null) onPick({ src: "govuk", division });
          }}
        >
          <option value="">{TEXT.divisionChoose}</option>
          {DIVISIONS.map((d) => (
            <option key={d} value={d}>
              {TEXT.name({ src: "govuk", division: d })}
            </option>
          ))}
        </select>
      )}
      {source === "ics" && (
        <div className="ics-load">
          <input type="text" aria-label={TEXT.link} placeholder={TEXT.linkExample} value={url} onChange={(e) => setUrl(e.target.value)} />
          <input type="text" aria-label={TEXT.linkName} placeholder={TEXT.linkNameExample} value={icsName} onChange={(e) => setIcsName(e.target.value)} />
          <button type="button" className="button-small" onClick={loadIcs}>
            {T.calendar.load}
          </button>
        </div>
      )}
      {source === "ics" && ics !== null && ics.k === "loading" && <span className="note">{TEXT.linkLoading}</span>}
      {source === "ics" && ics !== null && ics.k === "failed" && <Failed said={ics.said} onRetry={loadIcs} />}
      {source === "ics" && ics !== null && ics.k === "ok" && (
        <ul className="ics-events" aria-label={TEXT.linkEvents}>
          {ics.value.events.map((ev) => {
            const consumer = ics.value.consumer;
            return (
              <li key={`${ev.date} ${ev.name}`}>
                <label>
                  <input type="checkbox" checked={ticked(consumer, ev.date)} onChange={(e) => tick(consumer, ev.date, e.target.checked)} />
                  <span className="when">{fmtFull(ev.date, style)}</span>
                  <span>{ev.name}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
