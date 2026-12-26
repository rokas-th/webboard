import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { normalizeName } from "../../actions/build";
import { Refused } from "../../actions/intents";
import { fmtFull, localToday } from "../../domain/dates";
import { CANCEL_LABEL, usesNativeAlert, type NativeAsk } from "../../services/alert";
import {
  AppError,
  licenceManage,
  licenceProducts,
  licencePurchase,
  licenceRestore,
  syncDeleteAccount,
  syncLinkClaim,
  syncLinkCode,
  syncPairJoin,
  syncReset,
  syncTurnOn,
  type Entitlement,
  type LicenceRestore,
  type ProductAccess,
  type StoreProduct,
  type SyncStatus,
} from "../../services/ipc";
import { WordedError } from "../../services/appError";
import { openLink } from "../../services/links";
import { codeKind } from "../../sync/codes";
import { syncHeld, type LicenceView } from "../../sync/licence";
import { chipText, type SyncState } from "../../sync/manager";
import { shareOffered } from "../../sync/offered";
import { useJoined, useLicence, useSyncRegistry, useSyncState } from "../../sync/SyncProvider";
import { Dialog } from "../common/Dialog";
import { inFlight } from "../../design/ui/inFlight";
import { LEGAL_TEXT, LEGAL_URLS, SUBSCRIPTIONS_ADDRESS, type LegalUrls } from "../common/legal";
import { NativeConfirm } from "../common/NativeConfirm";
import { OutLink } from "../common/OutLink";
import { Sheet } from "../common/Sheet";
import { toast } from "../../design/ui/Toast";
import { useDateStyle } from "../DeviceProvider";
import { EraseLine } from "./EraseLine";
import { SHARE_TEXT } from "../share/text";
import { useUiValue } from "../state";
import { enrolThenRestart, PaneFailures, usePaneCommand } from "./command";
import { DevicesPane } from "./DevicesPane";
import { CodePane } from "./PairPane";
import { DEFAULT_SERVER } from "./SetupPane";
import { SIGNED_OUT } from "./storeRule";
import { accessText, errorSentence, LINK_WORDS, periodText, planText, STORE_TEXT, storeSaid, storeWhole } from "./storeText";
import { errorSaid, errorWhole } from "../../services/errorSaid";
import { T } from "../../text";
import { SaidText } from "../common/SaidText";
import { faultWhole } from "../../sync/faultSaid";

type Shown =
  | { k: "waiting" }
  | { k: "unreadable" }
  | { k: "signed-out" }
  | { k: "pending" }
  | { k: "offer"; lapsed: boolean }
  | { k: "subscribed"; entitlement: Entitlement; access: ProductAccess };

const NOT_SIGNED_IN: readonly string[] = ["sync.unknown_account", "sync.unauthorized", "keychain.missing"];

const grantsSync = (plan: string): boolean => plan.startsWith("webboard.") || plan.startsWith("suite.");

export function shownOf(joined: SyncStatus | null, state: SyncState, view: LicenceView): Shown {
  if (joined === null) return { k: "waiting" };
  const code = state.kind === "error" ? state.code : null;
  if (joined.revoked) return { k: "signed-out" };
  if (joined.space === null) return view.read ? { k: "offer", lapsed: false } : { k: "waiting" };
  if (SIGNED_OUT.some((c) => c === code) || view.problems.some((e) => NOT_SIGNED_IN.includes(e.code))) return { k: "signed-out" };
  const { entitlement } = view;
  const access = entitlement?.products.webboard;
  if (entitlement !== null && access !== undefined) return { k: "subscribed", entitlement, access };
  if (view.pending) return { k: "pending" };
  if (code === "lapsed" || entitlement?.sources.some((s) => grantsSync(s.plan)) === true) return { k: "offer", lapsed: true };
  if (!view.read) return { k: "waiting" };
  if (entitlement === null && view.problems.length > 0) return { k: "unreadable" };
  return { k: "offer", lapsed: false };
}

const hasAccount = (joined: SyncStatus | null): boolean => joined !== null && !joined.revoked && joined.space?.account !== undefined;

const boughtFromApple = (e: Entitlement, access: ProductAccess): boolean => access.via === "apple" || e.sources.some((s) => s.provider === "apple" && (s.state === "active" || s.state === "grace"));

const knownUnsubscribed = (view: LicenceView): boolean =>
  view.read &&
  !view.pending &&
  view.problems.length === 0 &&
  view.unverified === 0 &&
  view.unsettled === null &&
  view.refused?.unfinished !== true &&
  view.entitlement !== null &&
  view.entitlement.products.webboard === undefined &&
  view.entitlement.sources.every((s) => (s.state === "lapsed" || s.state === "revoked") && !s.renews);

const UNFINISHED: readonly string[] = ["licence.server_unreachable", "licence.server_error"];

const failuresOf = (e: unknown): readonly unknown[] => (e instanceof PaneFailures ? e.failures : [e]);

const sayError = (e: unknown): unknown => {
  if (!(e instanceof AppError)) return e;
  const said = storeSaid(e);
  return said.text === e.message ? e : new WordedError(e.code, said, e);
};

const inWords = (e: unknown): unknown => (e instanceof PaneFailures ? new PaneFailures(e.failures.map(sayError)) : sayError(e));

const isYearly = (p: StoreProduct): boolean => p.period?.unit === "year";

const yearlyFirst = (products: readonly StoreProduct[]): StoreProduct[] => [...products.filter(isYearly), ...products.filter((p) => !isYearly(p))];

function Products(p: { busy: boolean; primary: boolean; onBuy(id: string): void }) {
  const [products, setProducts] = useState<readonly StoreProduct[] | null>(null);
  const [failure, setFailure] = useState<AppError | null>(null);
  const live = useRef(true);
  const load = useCallback((): void => {
    setFailure(null);
    setProducts(null);
    void licenceProducts().then(
      (found) => {
        if (live.current) setProducts(yearlyFirst(found.products));
      },
      (e: unknown) => {
        if (!(e instanceof AppError)) throw e;
        if (live.current) setFailure(e);
      },
    );
  }, []);
  useEffect(() => {
    live.current = true;
    load();
    return () => {
      live.current = false;
    };
  }, [load]);
  if (failure !== null || products?.length === 0) {
    const none = failure === null || failure.code === "licence.unavailable";
    return (
      <>
        {none && <p className="sync-store-line">{STORE_TEXT.noProducts}</p>}
        {failure !== null && (
          <p className="sync-error bad">
            <SaidText of={none ? errorSaid(failure) : storeSaid(failure)} />
          </p>
        )}
        <div className="sync-buttons">
          <button type="button" data-retry="products" onClick={load}>
            {STORE_TEXT.retry}
          </button>
        </div>
      </>
    );
  }
  if (products === null) return <p className="sync-store-line dim">{STORE_TEXT.loadingProducts}</p>;
  return (
    <div className="sync-products">
      {products.map((x, i) => {
        const period = periodText(x.period);
        return (
          <button key={x.id} type="button" className={p.primary && i === 0 ? "sync-product button-primary" : "sync-product"} data-product={x.id} {...inFlight(p.busy, () => p.onBuy(x.id))}>
            <span className="sync-product-name">{x.name}</span> <span className="sync-product-price">{period === null ? x.displayPrice : `${x.displayPrice} ${period}`}</span>
          </button>
        );
      })}
    </div>
  );
}

const ENROL = { pair: syncPairJoin, link: syncLinkClaim } as const;

const enrolBy = (code: string): (typeof ENROL)[keyof typeof ENROL] => {
  const kind = codeKind(code);
  if (kind === null) throw new Refused(STORE_TEXT.codeUnknown);
  if (kind === "invite") throw new Refused(shareOffered() ? STORE_TEXT.codeInvite : STORE_TEXT.codeInviteElsewhere);
  return ENROL[kind];
};

function LinkClaim(p: { asked: boolean; busy: boolean; onClaim(code: string): void }) {
  const [revealed, setRevealed] = useState(false);
  const [code, setCode] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    if (revealed) input.current?.focus();
  }, [revealed]);
  if (!revealed && !p.asked)
    return (
      <div className="sync-buttons">
        <button type="button" className="sync-have-code" onClick={() => setRevealed(true)}>
          {STORE_TEXT.haveCode}
        </button>
      </div>
    );
  return (
    <>
      <p className="sync-store-line">{STORE_TEXT.haveCode}</p>
      <p className="sync-store-line dim">{STORE_TEXT.codeWhere}</p>
      <label className="sync-field" htmlFor={id}>
        <span>{STORE_TEXT.linkCode}</span>
        <input ref={input} id={id} type="text" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      <div className="sync-buttons">
        <button type="button" {...inFlight(p.busy, () => p.onClaim(code))}>
          {STORE_TEXT.join}
        </button>
      </div>
    </>
  );
}

export function LegalLinks(p: { urls: LegalUrls }) {
  const links = [
    { text: LEGAL_TEXT.privacy, url: p.urls.privacy },
    { text: LEGAL_TEXT.terms, url: p.urls.terms },
  ].flatMap(({ text, url }) => (url === null ? [] : [{ text, url }]));
  if (links.length === 0) return null;
  return (
    <p className="sync-store-line sync-legal">
      {links.map(({ text, url }) => (
        <OutLink key={text} url={url} text={text} />
      ))}
    </p>
  );
}

const deleteAsk = (lines: readonly string[]): NativeAsk => ({
  title: STORE_TEXT.deleteTitle,
  message: lines.join(" "),
  confirm: { label: STORE_TEXT.deleteConfirm, destructive: true },
  cancel: CANCEL_LABEL,
});

function DeleteConfirm(p: { frame: "dialog" | "sheet"; unsubscribed: boolean; busy: boolean; onDelete(): void; onClose(): void }) {
  const lines = [STORE_TEXT.deleteLine, ...(shareOffered() ? [STORE_TEXT.deleteShares] : []), ...(p.unsubscribed ? [] : [STORE_TEXT.deleteSubscription])];
  const [ask] = useState(() => deleteAsk(lines));
  if (usesNativeAlert()) return <NativeConfirm ask={ask} run={p.onDelete} onClose={p.onClose} />;
  const body: ReactNode = (
    <>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <div className="modal-actions">
        <button type="button" onClick={p.onClose}>
          {CANCEL_LABEL}
        </button>
        <button type="button" className="button-danger" {...inFlight(p.busy, p.onDelete)}>
          {STORE_TEXT.deleteConfirm}
        </button>
      </div>
    </>
  );
  if (p.frame === "sheet")
    return (
      <Sheet open title={STORE_TEXT.deleteTitle} onClose={p.onClose}>
        <div className="reload-sheet">{body}</div>
      </Sheet>
    );
  return (
    <Dialog label={STORE_TEXT.deleteTitle} onClose={p.onClose}>
      {body}
    </Dialog>
  );
}

function Invited() {
  const { setUi } = useUiValue();
  return (
    <>
      <p className="sync-store-line">{STORE_TEXT.invited}</p>
      <div className="sync-buttons">
        <button type="button" onClick={() => setUi({ settings: null, dialog: { t: "share-join" } })}>
          {SHARE_TEXT.open}
        </button>
      </div>
    </>
  );
}

function PlanLine(p: { entitlement: Entitlement; access: ProductAccess }) {
  const style = useDateStyle();
  const { access } = p;
  const source = p.entitlement.sources.find((s) => s.provider === access.via && s.until === access.until && grantsSync(s.plan));
  const date = access.until === null ? null : fmtFull(localToday(new Date(access.until)), style);
  return (
    <p className="sync-store-line sync-plan">
      <span className="sync-plan-name">{source === undefined ? STORE_TEXT.offerTitle : planText(source.plan)}</span> <span className="dim">{accessText(access, date)}</span>
    </p>
  );
}

export function StorePane(p: { frame: "dialog" | "sheet"; claim: boolean; onSpace(): void }) {
  const { state, manager, restart } = useSyncState();
  const registry = useSyncRegistry();
  const joined = useJoined();
  const { licence, view } = useLicence();
  const cmd = usePaneCommand("store", "enrol");
  const [nothing, setNothing] = useState(false);
  const [restoreUnverified, setRestoreUnverified] = useState(0);
  const [notApproved, setNotApproved] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const root = useRef<HTMLElement>(null);
  const known = joined !== null;
  useEffect(() => {
    if (known) void licence.read();
  }, [licence, known]);
  const shown = shownOf(joined, state, view);
  const painted = useRef(shown.k);
  useEffect(() => {
    if (painted.current === shown.k) return;
    painted.current = shown.k;
    if (document.activeElement === null || document.activeElement === document.body) root.current?.focus();
  }, [shown.k]);

  const run = (work: () => Promise<void>, buying = false): void =>
    cmd.run(async () => {
      licence.refuse(null);
      setRestoreUnverified(0);
      setNothing(false);
      setNotApproved(false);
      try {
        await work();
      } catch (e) {
        const said = failuresOf(inWords(e));
        if (!said.every((f) => f instanceof AppError || f instanceof Refused)) throw e;
        licence.refuse({
          lines: said.map(errorWhole),
          buying,
          unfinished: said.some((f) => f instanceof AppError && UNFINISHED.includes(f.code)),
          newAccount: said.some((f) => f instanceof AppError && f.code === "licence.link_choice"),
        });
        if (buying)
          await licence.read().catch((r: unknown) => {
            throw new PaneFailures([...said, r]);
          });
        throw inWords(e);
      }
    });
  const buy = (id: string): void =>
    run(async () => {
      const name = normalizeName(registry.device.name);
      let outcome = "";
      let changed = true;
      await enrolThenRestart(
        async () => {
          const bought = await licencePurchase(id, DEFAULT_SERVER, name);
          outcome = bought.outcome;
          changed = bought.outcome === "purchased" || bought.created !== null;
          if (bought.outcome === "purchased") await syncTurnOn();
          if (bought.outcome === "cancelled" && bought.created !== null) {
            await syncDeleteAccount();
            changed = false;
          }
        },
        async () => {
          if (changed) await restart();
        },
      );
      if (outcome === "cancelled") return;
      licence.setPending(outcome === "pending");
      if (outcome === "purchased") toast(STORE_TEXT.subscribed);
      await licence.read();
    }, true);
  const checkAgain = (): void =>
    run(async () => {
      await licence.read();
      const now = licence.view();
      if (now.problems.length > 0 || syncHeld(now.entitlement)) return;
      licence.setPending(false);
      setNotApproved(true);
    });
  const freshRestore = async (name: string, newAccount: boolean): Promise<LicenceRestore> => {
    const found = await licenceRestore(DEFAULT_SERVER, name, newAccount);
    if (!found.failed.some((f) => f.code === "licence.stale_proof")) return found;
    setRefreshing(true);
    try {
      const again = await licenceRestore(DEFAULT_SERVER, name, newAccount);
      if (again.outcome === "cancelled") return found;
      return found.outcome === "restored" ? { ...found, unverified: again.unverified, failed: again.failed } : again;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      return { ...found, failed: [...found.failed, { code: e.code, message: e.message }] };
    } finally {
      setRefreshing(false);
    }
  };
  const restore = (newAccount: boolean): void =>
    run(async () => {
      const name = normalizeName(registry.device.name);
      let outcome = "";
      let unverified = 0;
      let failed: readonly AppError[] = [];
      await enrolThenRestart(
        async () => {
          const found = await freshRestore(name, newAccount);
          outcome = found.outcome;
          unverified = found.unverified;
          failed = found.failed.map(({ code, message }) => new AppError(code, message));
          if (outcome === "restored") await syncTurnOn();
        },
        async () => {
          if (outcome !== "cancelled" && outcome !== "nothing") await restart();
        },
      );
      if (outcome === "cancelled") return;
      if (outcome === "restored") toast(STORE_TEXT.restored);
      setNothing(outcome === "nothing");
      setRestoreUnverified(unverified);
      if (failed.length > 0) throw new PaneFailures(failed);
      await licence.read();
    }, true);
  const claim = (code: string): void =>
    run(async () => {
      const enrol = enrolBy(code);
      const name = normalizeName(registry.device.name);
      let original = false;
      await enrolThenRestart(async () => {
        original = (await enrol(DEFAULT_SERVER, code, name)).account === undefined;
        if (original) p.onSpace();
      }, restart);
      toast(original ? T.sync.form.joined : STORE_TEXT.joined);
      if (!original) await licence.read();
    });
  const manage = (): void =>
    run(async () => {
      try {
        await licenceManage();
      } catch (e) {
        if (!(e instanceof AppError) || e.code !== "licence.unavailable") throw e;
        await openLink(SUBSCRIPTIONS_ADDRESS);
        return;
      }
      await licence.read();
    });
  const remove = (): void =>
    run(async () => {
      manager.stop();
      await enrolThenRestart(async () => {
        try {
          await syncDeleteAccount();
        } finally {
          setDeleting(false);
        }
      }, restart);
      toast(STORE_TEXT.deleted);
      await licence.read();
    });
  const reset = (): void =>
    run(async () => {
      await syncReset();
      await restart();
      await licence.read();
    });

  const sharing = shareOffered();
  const deletable = hasAccount(joined) && shown.k !== "waiting" && shown.k !== "signed-out";
  const problems = view.problems.map(storeWhole);
  const stopped = shown.k === "signed-out" && state.kind === "error" ? [faultWhole(state) ?? chipText(state, () => null)] : [];
  const updates = [view.unsettled, view.deaf].flatMap((e) => (e === null ? [] : [storeWhole(e)]));
  const unverifiedCount = Math.max(view.unverified ?? 0, restoreUnverified);
  const unverified = unverifiedCount > 0 ? [errorSentence("licence.unverified", "")] : [];
  const lines = [...new Set([...stopped, ...cmd.errors, ...(view.refused?.lines ?? []), ...problems, ...updates, ...unverified])];
  const safe = view.refused?.buying === true && (syncHeld(view.entitlement) || view.claimable);
  const unsure = safe || view.refused?.unfinished === true || view.problems.length > 0 || view.unsettled !== null;
  const retry = shown.k !== "signed-out" && (unsure || view.deaf !== null);
  const choice = view.refused?.newAccount === true;
  const restoreButton = (
    <div className="sync-buttons">
      <button type="button" className={view.claimable ? "button-primary" : undefined} {...inFlight(cmd.busy, () => restore(false))}>
        {STORE_TEXT.restore}
      </button>
    </div>
  );
  return (
    <>
      <section ref={root} className="sync-pane sync-store" aria-label={STORE_TEXT.offerTitle} data-store-pane={shown.k} tabIndex={-1}>
        {shown.k === "waiting" && state.kind !== "error" && <p className="sync-store-line dim">{STORE_TEXT.checking}</p>}
        {shown.k === "unreadable" && <p className="sync-store-line">{STORE_TEXT.unreadable}</p>}
        {shown.k === "signed-out" && (
          <>
            <h4 className="sync-store-title">{STORE_TEXT.signedOutTitle}</h4>
            <p className="sync-store-line">{STORE_TEXT.signedOutLine}</p>
            <div className="sync-buttons">
              <button type="button" className="button-danger" {...inFlight(cmd.busy, reset)}>
                {STORE_TEXT.reset}
              </button>
            </div>
          </>
        )}
        {shown.k === "pending" && (
          <>
            <h4 className="sync-store-title">{STORE_TEXT.pendingTitle}</h4>
            <p className="sync-store-line" role="status">
              {STORE_TEXT.pendingLine}
            </p>
            <div className="sync-buttons">
              <button type="button" {...inFlight(cmd.busy, checkAgain)}>
                {STORE_TEXT.checkAgain}
              </button>
            </div>
          </>
        )}
        {shown.k === "offer" && (
          <>
            <h4 className="sync-store-title">{shown.lapsed ? STORE_TEXT.lapsedTitle : STORE_TEXT.offerTitle}</h4>
            {shown.lapsed && <p className="sync-store-line">{STORE_TEXT.lapsedLine}</p>}
            {shown.lapsed && <EraseLine className="sync-store-line" />}
            {notApproved && (
              <p className="sync-store-line" role="status">
                {STORE_TEXT.notApproved}
              </p>
            )}
            <ul className="sync-benefits">
              {[...STORE_TEXT.benefits, ...(sharing ? [STORE_TEXT.benefitShare] : [])].map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {view.claimable && (
              <>
                <p className="sync-store-line" role="status">
                  {STORE_TEXT.found}
                </p>
                {restoreButton}
              </>
            )}
            {!unsure && <Products busy={cmd.busy} primary={!view.claimable} onBuy={buy} />}
            <p className="sync-store-line dim">{STORE_TEXT.renewal}</p>
            <LegalLinks urls={LEGAL_URLS} />
            {!view.claimable && restoreButton}
            {nothing && unverifiedCount === 0 && (
              <p className="sync-store-line" role="status">
                {STORE_TEXT.nothingRestored}
              </p>
            )}
            {sharing && <Invited />}
            {hasAccount(joined) ? <p className="sync-store-line dim">{STORE_TEXT.oneAccount}</p> : <LinkClaim asked={p.claim || choice} busy={cmd.busy} onClaim={claim} />}
            {choice && !hasAccount(joined) && (
              <>
                <p className="sync-store-line">{STORE_TEXT.newAccountLine}</p>
                <div className="sync-buttons">
                  <button type="button" {...inFlight(cmd.busy, () => restore(true))}>
                    {STORE_TEXT.newAccount}
                  </button>
                </div>
              </>
            )}
          </>
        )}
        {shown.k === "subscribed" && (
          <>
            <PlanLine entitlement={shown.entitlement} access={shown.access} />
            <h4 className="sync-store-title">{STORE_TEXT.addDevice}</h4>
            <p className="sync-store-line">{STORE_TEXT.addDeviceLine}</p>
            <CodePane pane="link-code" issue={syncLinkCode} words={LINK_WORDS} />
            <h4 className="sync-store-title">{STORE_TEXT.devices}</h4>
            <DevicesPane />
            {boughtFromApple(shown.entitlement, shown.access) && (
              <div className="sync-buttons">
                <button type="button" {...inFlight(cmd.busy, manage)}>
                  {STORE_TEXT.manage}
                </button>
              </div>
            )}
          </>
        )}
        {refreshing && (
          <p className="sync-store-line" role="status">
            {STORE_TEXT.refreshing}
          </p>
        )}
        {safe && (
          <p className="sync-store-line" role="status">
            {STORE_TEXT.purchaseSafe}
          </p>
        )}
        {lines.map((line) => (
          <p key={line} className="sync-error bad" role="alert">
            {line}
          </p>
        ))}
        {retry && (
          <div className="sync-buttons">
            <button type="button" data-retry="licence" {...inFlight(cmd.busy, () => run(() => licence.retry()))}>
              {STORE_TEXT.retry}
            </button>
          </div>
        )}
        {deletable && (
          <div className="sync-buttons">
            <button type="button" className="button-danger" {...inFlight(cmd.busy || deleting, () => setDeleting(true))}>
              {STORE_TEXT.deleteAccount}
            </button>
          </div>
        )}
      </section>
      {deleting && <DeleteConfirm frame={p.frame} unsubscribed={knownUnsubscribed(view)} busy={cmd.busy} onDelete={remove} onClose={() => setDeleting(false)} />}
    </>
  );
}
