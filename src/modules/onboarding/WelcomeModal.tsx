import { useEffect, useState } from "react";
import { api, type OnboardingState, type OnboardingWelcome } from "../../api";
import { whyDisabled } from "../../components/whyDisabled";
import "./onboarding.css";

const day = (value?: string | null) => value
  ? new Date(value).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })
  : "";
const firstName = (name: string) => name.replace(/^(Mr|Mrs|Ms|Dr|Prof)\.?\s+/i, "").split(/\s+/)[0] || name;

/** First sign-in: the member's details, who they work with and the work already waiting for them. */
export default function WelcomeModal({ token, profile, onDone, onOpen }: {
  token: string;
  profile: OnboardingState["profile"];
  /** Marks the welcome as seen. */
  onDone: () => Promise<void>;
  /** Goes to a screen (Tasks, Assignments) after closing. */
  onOpen: (screen: string) => void;
}) {
  const [welcome, setWelcome] = useState<OnboardingWelcome | null>(null);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    api.onboardingWelcome(token).then(setWelcome).catch(() => setWelcome({ people: [], assignments: [], tasks: [] }));
  }, [token]);

  const finish = async (screen?: string) => {
    setClosing(true);
    try {
      await onDone();
      if (screen) onOpen(screen);
    } finally {
      setClosing(false);
    }
  };

  return (
    <div className="onboarding-backdrop">
      <section className="onboarding-welcome" role="dialog" aria-modal="true" aria-labelledby="onboarding-welcome-title">
        <header className="onboarding-welcome-head">
          <small>WELCOME TO REDESY</small>
          <h2 id="onboarding-welcome-title">Karibu, {firstName(profile.name)}</h2>
          <p>REDESY is where the Research Department plans its work, writes reports together and keeps its records. Here is what is set up for you.</p>
        </header>

        <div className="onboarding-welcome-body">
          <section className="onboarding-card" aria-labelledby="onboarding-details">
            <h3 id="onboarding-details"><b>1</b> Your details</h3>
            <dl>
              <div><dt>Name</dt><dd>{profile.name}</dd></div>
              <div><dt>Email</dt><dd>{profile.email}</dd></div>
              <div><dt>Role</dt><dd>{profile.role}</dd></div>
              <div><dt>Division</dt><dd>{profile.division || "Not set"}</dd></div>
              <div><dt>Supervisor</dt><dd>{profile.supervisorName ? `${profile.supervisorName}${profile.supervisorRole ? ` · ${profile.supervisorRole}` : ""}` : "Not set"}</dd></div>
            </dl>
            <p className="onboarding-note">Something wrong? Ask your System Administrator to correct it.</p>
          </section>

          <section className="onboarding-card" aria-labelledby="onboarding-people">
            <h3 id="onboarding-people"><b>2</b> Who you work with</h3>
            {!welcome ? <p className="onboarding-muted">Loading…</p> : welcome.people.length ? (
              <ul className="onboarding-people">
                {welcome.people.map((person) => (
                  <li key={person.id}>
                    <span className="onboarding-initials" aria-hidden="true">{person.name.replace(/^(Mr|Mrs|Ms|Dr|Prof)\.?\s+/i, "").split(/\s+/).slice(0, 2).map((part) => part[0]).join("")}</span>
                    <span><strong>{person.name}</strong><small>{person.relation} · {person.role}</small></span>
                  </li>
                ))}
              </ul>
            ) : <p className="onboarding-muted">Your team will show here once your supervisor is set.</p>}
          </section>

          <section className="onboarding-card onboarding-card-wide" aria-labelledby="onboarding-work">
            <h3 id="onboarding-work"><b>3</b> Your work now</h3>
            {!welcome ? <p className="onboarding-muted">Loading…</p> : welcome.tasks.length || welcome.assignments.length ? (
              <div className="onboarding-work">
                {welcome.tasks.length > 0 && (
                  <div>
                    <h4>Tasks assigned to you</h4>
                    <ul>{welcome.tasks.map((task) => (
                      <li key={task.id}><strong>{task.title}</strong><small>{task.assignment_title}{task.due_date ? ` · due ${day(task.due_date)}` : ""} · {task.status}</small></li>
                    ))}</ul>
                  </div>
                )}
                {welcome.assignments.length > 0 && (
                  <div>
                    <h4>Assignments you are on</h4>
                    <ul>{welcome.assignments.map((assignment) => (
                      <li key={assignment.id}><strong>{assignment.title}</strong><small>{assignment.member_role}{assignment.due_date ? ` · due ${day(assignment.due_date)}` : ""} · {assignment.status}</small></li>
                    ))}</ul>
                  </div>
                )}
              </div>
            ) : <p className="onboarding-muted">Nothing is assigned to you yet. Work your supervisor gives you will appear in Tasks.</p>}
          </section>
        </div>

        <footer className="onboarding-welcome-foot">
          <span>A short “Getting started” list on your dashboard helps with your first two weeks.</span>
          <div>
            {welcome && welcome.tasks.length > 0 && (
              <button type="button" className="onboarding-secondary" disabled={closing} title={whyDisabled(closing, [closing, "Please wait."])} onClick={() => void finish("Tasks")}>Open my tasks</button>
            )}
            <button type="button" className="onboarding-primary" disabled={closing} title={whyDisabled(closing, [closing, "Please wait."])} onClick={() => void finish()}>Get started</button>
          </div>
        </footer>
      </section>
    </div>
  );
}
