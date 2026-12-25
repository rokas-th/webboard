import type { MouseEvent as ReactMouseEvent } from "react";
import type { PickSection } from "../common/ContextMenu";
import { pointBelow, usePickMenu } from "../common/pickMenu";
import { columnById } from "./columns";
import type { GroupBy, ListPrefs } from "./prefs";
import { BY_HAND, GROUP_BY, GROUP_LABELS, GROUP_PREFIX, PULL_CARET, sortedText } from "./text";

const GROUPINGS: readonly GroupBy[] = ["outline", "step", "assignee", "none"];

export const groupOfRow = (row: string): GroupBy => {
  const g = GROUPINGS.find((x) => x === row);
  if (g === undefined) throw new Error(`List: the Group by row ${JSON.stringify(row)} names no grouping`);
  return g;
};

export const groupSection = (prefs: ListPrefs): PickSection => ({
  title: GROUP_BY,
  rows: GROUPINGS.map((g) => ({
    id: g,
    title: GROUP_LABELS[g],
    checked: prefs.group === g,
    checkable: true,
  })),
});

export function ListBar(p: { prefs: ListPrefs; count: string | null; tools: boolean; onPrefs(next: ListPrefs): void }) {
  const grouping = usePickMenu(GROUP_BY);
  const { prefs } = p;

  const openGroup = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    const anchor = e.currentTarget;
    grouping.open("group", anchor, pointBelow(anchor), [groupSection(prefs)], (row) => p.onPrefs({ ...prefs, group: groupOfRow(row) }));
  };

  const sortKeys = prefs.sort.map((s) => ({
    title: columnById(s.id).title,
    dir: s.dir,
  }));

  return (
    <>
      <div className="list-status">
        {sortKeys.length === 0 ? (
          <span className="sort-summary plan-order">{BY_HAND}</span>
        ) : (
          <span className="sort-summary">
            {sortedText(sortKeys)}
            <button type="button" className="link-button" onClick={() => p.onPrefs({ ...prefs, sort: [] })}>
              {BY_HAND}
            </button>
          </span>
        )}
        {p.count !== null && <span className="list-count">{p.count}</span>}
        {p.tools && (
          <span className="list-tools">
            <button type="button" className="tool-btn" data-list="group" aria-haspopup="menu" aria-expanded={grouping.openFor !== null} onClick={openGroup}>
              {GROUP_PREFIX}
              <span className="tool-val">{GROUP_LABELS[prefs.group]}</span>
              <span className="pull-caret" aria-hidden="true">
                {` ${PULL_CARET}`}
              </span>
            </button>
          </span>
        )}
      </div>
      {grouping.node}
    </>
  );
}
