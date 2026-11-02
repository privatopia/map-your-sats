export type GraphViewMode = 'graph' | 'flow';

/** Chooses between the graph canvas and the Flow transaction explorer. */
export function GraphViewSwitch({
  mode,
  onChange,
}: {
  mode: GraphViewMode;
  onChange: (mode: GraphViewMode) => void;
}) {
  return (
    <div className="view-toggle graph-view-switch" role="group" aria-label="Graph view">
      {(
        [
          ['graph', 'Graph', 'Graph of the transactions, outputs and addresses you added'],
          ['flow', 'Flow', 'Follow transactions input by input and output by output'],
        ] as const
      ).map(([value, label, title]) => (
        <button
          key={value}
          className={mode === value ? 'active' : ''}
          aria-pressed={mode === value}
          title={title}
          onClick={() => mode !== value && onChange(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
