type Props = {
  title: string;
  outcome: string;
  nextAction: string;
  onClose: () => void;
  onContinue?: () => void;
  continueLabel?: string;
};

export default function WorkflowNextActionDialog({ title, outcome, nextAction, onClose, onContinue, continueLabel = "Continue to next action" }: Props) {
  // Uwazi's "Done" dialog: what happened, then the next step, then stay or continue.
  return <div className="workflow-next-action-backdrop">
    <section className="workflow-next-action-dialog" role="dialog" aria-modal="true" aria-labelledby="workflow-next-action-title">
      <header className="workflow-next-action-band">
        <small>Done</small>
        <h2 id="workflow-next-action-title">{title}</h2>
      </header>
      <p className="workflow-next-action-outcome">{outcome}</p>
      <div className="workflow-next-action-next"><span>Next steps</span><p>{nextAction}</p></div>
      <footer>
        {onContinue
          ? <><button type="button" onClick={onClose}>Stay on this page</button><button type="button" className="primary" onClick={() => { onContinue(); onClose(); }}>{continueLabel}</button></>
          : <button type="button" className="primary" onClick={onClose}>Done</button>}
      </footer>
    </section>
  </div>;
}
