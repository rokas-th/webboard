import { afterEach, expect, it, vi } from "vitest";
import { LOG_STYLE } from "../../domain/dates";
import type { PlanSession } from "../../store/session";
import { testSession } from "../../test/session";
import { choicesFor } from "./cells";
import { rowContext } from "./columns";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

it("a Step cell offers the steps nobody renamed under their German names", async () => {
  const { session } = await testSession([{ id: "a", name: "Lens order", horizon: "later" }]);
  sessions.push(session);
  const ctx = rowContext(session.view(), () => "", null, LOG_STYLE);
  expect(choicesFor(ctx, "a", "step").map((o) => o.label)).toEqual(["Jetzt", "Als Nächstes", "Später", "Erledigt"]);
});
