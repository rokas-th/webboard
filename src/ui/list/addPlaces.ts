import type { AddAt } from "../../actions/newItem";
import { goneSet } from "../../domain/derive";
import type { ItemId } from "../../domain/model";
import { childrenOf } from "../../plan/project";
import type { RowContext } from "./columns";
import { listGroups } from "./groups";
import { ALL_KEY, outlineSectionKey, type ListSection, type SectionOf } from "./model";
import type { GroupBy } from "./prefs";
import { groupLostText, personLostText, stepLostText } from "./text";

const placeLost = (ctx: RowContext, at: AddAt): boolean => {
  switch (at.k) {
    case "group":
      return at.group !== null && (!ctx.view.plan.items.has(at.group) || goneSet(ctx.view.plan).has(at.group));
    case "step":
      return !ctx.board.steps.some((s) => s.id === at.step);
    case "person":
      return !ctx.view.people.people.some((p) => p.id === at.person);
    case "unassigned":
    case "all":
      return false;
  }
};

const placeOf = (of: SectionOf): AddAt | null => {
  switch (of.k) {
    case "step":
      return of.step === null ? null : { k: "step", step: of.step };
    case "former":
      return null;
    case "group":
    case "person":
    case "unassigned":
    case "all":
      return of;
  }
};

export function addAtOf(ctx: RowContext, of: SectionOf): AddAt | null {
  const at = placeOf(of);
  return at === null || placeLost(ctx, at) ? null : at;
}

export function lostText(ctx: RowContext, at: AddAt, text: string): string | null {
  if (!placeLost(ctx, at)) return null;
  if (at.k === "step") return stepLostText(text);
  return at.k === "person" ? personLostText(text) : groupLostText(text);
}

const groupSectionOf = (group: ItemId | null, title: string): ListSection => ({ key: outlineSectionKey(group), of: { k: "group", group }, title, swatch: null, group, rows: [] });

const fillable = (ctx: RowContext, group: ItemId | null): boolean => !placeLost(ctx, { k: "group", group }) && childrenOf(ctx.view.plan, group).every((i) => i.trashed);

export function withAddSections(ctx: RowContext, group: GroupBy, sections: readonly ListSection[], blank: boolean): readonly ListSection[] {
  if (!blank) return sections;
  if (group !== "outline") return sections.length > 0 ? sections : [{ key: ALL_KEY, of: { k: "all" }, title: "", swatch: null, group: null, rows: [] }];
  const shown = new Map(sections.map((s) => [s.key, s]));
  const all = listGroups(ctx.view).flatMap((g) => {
    const known = shown.get(outlineSectionKey(g.group));
    if (known !== undefined) return [known];
    return fillable(ctx, g.group) ? [groupSectionOf(g.group, g.name)] : [];
  });
  return all.length > 0 ? all : [groupSectionOf(null, "")];
}
