import { cellsOf, type StageLayout } from '../lib/workspace.ts';

export function LayoutGlyph({ layout }: { layout: StageLayout }) {
  return (
    <span
      className="grid gap-px"
      style={{
        gridTemplateColumns: `repeat(${layout.columns}, 5px)`,
        gridTemplateRows: `repeat(${layout.rows}, 5px)`,
      }}
    >
      {Array.from({ length: cellsOf(layout) }, (_, index) => (
        <span key={index} className="bg-current" />
      ))}
    </span>
  );
}
