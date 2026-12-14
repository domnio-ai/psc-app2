// Memos in the Document Repository: start a new memo, see your own memos and those waiting for your
// approval, and open one in the live editor.
import { useCallback, useEffect, useMemo, useState } from "react";
import LiveMemo from "./LiveMemo";
import MemoDetailsForm from "./MemoDetailsForm";
import { createMemo, listApproverOptions, listMemos, type ApproverOption, type MemoListItem } from "./memoApi";
import "./memos.css";

type Props = {
  token: string;
  currentUserId: string;
  currentUserName: string;
};

type View = "awaiting" | "mine" | "all";

export default function MemosPanel({ token, currentUserId, currentUserName }: Props) {
  const [memos, setMemos] = useState<MemoListItem[]>([]);
  const [options, setOptions] = useState<ApproverOption[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);

  const refresh = useCallback(async () => {
    try {
      setMemos(await listMemos(token));
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Memos could not be loaded.");
    }
  }, [token]);

  useEffect(() => {
    void refresh();
    listApproverOptions(token).then(setOptions, () => setOptions([]));
  }, [refresh, token]);

  const awaiting = useMemo(() => memos.filter((memo) => memo.awaitingMe), [memos]);
  const mine = useMemo(() => memos.filter((memo) => memo.mine), [memos]);
  const shownView: View = view ?? (awaiting.length ? "awaiting" : "mine");
  const rows = shownView === "awaiting" ? awaiting : shownView === "mine" ? mine : memos;

  return (
    <section className="memos-panel" aria-label="Memos">
      <header>
        <div>
          <small>MEMOS</small>
          <h3>Internal memos</h3>
          <span>Written together in the live editor, approved in order, published here when final.</span>
        </div>
        <button type="button" onClick={() => setCreating(true)}>
          + New memo
        </button>
      </header>

      {creating && (
        <div className="memo-create" role="dialog" aria-label="New memo">
          <h4>New memo</h4>
          <MemoDetailsForm
            value={{ subject: "", to: "", cc: "", classification: "INTERNAL", approverIds: [] }}
            options={options}
            busy={busy}
            submitLabel="Create and open memo"
            onCancel={() => setCreating(false)}
            onSubmit={async (input) => {
              setBusy(true);
              try {
                const memo = await createMemo(token, input);
                setCreating(false);
                await refresh();
                setOpenId(memo.id);
              } catch (caught) {
                setError(caught instanceof Error ? caught.message : "The memo could not be created.");
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
      )}

      {error && (
        <p className="memo-message error" role="alert">
          {error}
        </p>
      )}

      <div className="memos-tabs" role="tablist" aria-label="Memo lists">
        {(
          [
            ["awaiting", `Awaiting my approval (${awaiting.length})`],
            ["mine", `My memos (${mine.length})`],
            ["all", `All my memos and approvals (${memos.length})`],
          ] as [View, string][]
        ).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={shownView === key} className={shownView === key ? "active" : ""} onClick={() => setView(key)}>
            {label}
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="memo-hint">{shownView === "awaiting" ? "No memos are waiting for you." : "No memos yet."}</p>
      ) : (
        <table className="memos-table">
          <thead>
            <tr>
              <th>Reference</th>
              <th>Subject</th>
              <th>From</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((memo) => (
              <tr key={memo.id}>
                <td>{memo.reference}</td>
                <td>{memo.subject}</td>
                <td>{memo.authorName}</td>
                <td>
                  <span className={`memo-status memo-status-${memo.status.toLowerCase().replace(/\s+/g, "-")}`}>
                    {memo.awaitingMe ? "Awaiting you" : memo.status}
                  </span>
                </td>
                <td>
                  <button type="button" onClick={() => setOpenId(memo.id)} aria-label={`Open memo ${memo.reference}`}>
                    Open
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {openId && (
        <LiveMemo
          token={token}
          memoId={openId}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          approverOptions={options}
          onChanged={() => void refresh()}
          onClose={() => {
            setOpenId(null);
            void refresh();
          }}
        />
      )}
    </section>
  );
}
