import { Component, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity, Braces, ChevronRight, CircleHelp, CodeXml, GitCompareArrows, Hash,
  LockKeyhole, Moon, ScanSearch, Sun, Zap,
} from "lucide-react";
import { Auditor, useAuditor } from "./Auditor";
import { Triage, useTriage } from "./Triage";
import { drift, hash, reports } from "./presets";
import { Modal } from "./shared";
import mark from "./mark.svg";
import "./style.css";

const tabs = [
  { id: "audit", label: "Selector Auditor", icon: ScanSearch },
  { id: "triage", label: "Report Triage", icon: Activity },
] as const;
type Tab = typeof tabs[number]["id"];

function App() {
  const [tab, setTab] = useState<Tab>("audit");
  const [dark, setDark] = useState(false);
  const [help, setHelp] = useState(false);
  const audit = useAuditor();
  const triage = useTriage();
  const isAudit = tab === "audit";
  const presets = [
    { id: "drift", label: "Selector drift", icon: GitCompareArrows, active: isAudit && audit.draft === drift,
      load: () => { setTab("audit"); audit.run(drift); } },
    { id: "hash", label: "Hash & whitespace", icon: Hash, active: isAudit && audit.draft === hash,
      load: () => { setTab("audit"); audit.run(hash); } },
    ...(["playwright-json", "junit-xml"] as const).map((format, index) => ({
      id: format, label: index ? "JUnit XML" : "Playwright JSON", icon: index ? CodeXml : Braces,
      active: !isAudit && triage.draft === reports[format],
      load: () => { setTab("triage"); triage.run(reports[format]); },
    })),
  ];
  useEffect(() => {
    document.title = "FlakeGuard · " + (isAudit ? "Selector Auditor" : "Report Triage");
  }, [isAudit]);

  return <div className={dark ? "app dark" : "app"}>
    <header className="top">
      <div className="container navbar">
        <div className="brand"><img src={mark} alt="" />FlakeGuard</div>
        <nav aria-label="Workspaces" role="tablist" onKeyDown={event => {
          if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? "audit" : event.key === "End" || isAudit ? "triage" : "audit";
          setTab(next);
          document.getElementById(next + "-tab")?.focus();
        }}>
          {tabs.map(({ id, label, icon: Icon }) => <button key={id} role="tab" id={id + "-tab"}
            data-testid={id + "-tab"} aria-selected={tab === id} aria-controls={id + "-workspace"}
            tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>
            <Icon />{label}
          </button>)}
        </nav>
        <div className="tools">
          <span className="local"><span />Runs locally</span>
          <button className="icon" data-testid="theme-toggle" title={dark ? "Light theme" : "Dark theme"}
            aria-label={dark ? "Use light theme" : "Use dark theme"} onClick={() => setDark(!dark)}>
            {dark ? <Sun /> : <Moon />}
          </button>
          <a className="icon" href="https://github.com/Tanveer6905/flakeguard" target="_blank"
            rel="noreferrer" aria-label="FlakeGuard on GitHub" title="GitHub repository">
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 .8a11.5 11.5 0 0 0-3.64 22.4c.58.1.79-.25.79-.56v-2.23c-3.2.7-3.88-1.35-3.88-1.35-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.09-.7.09-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.16 1.18a11 11 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.76.12 3.05.74.81 1.18 1.84 1.18 3.1 0 4.42-2.7 5.4-5.26 5.68.42.36.78 1.06.78 2.14v3.23c0 .32.21.67.8.56A11.5 11.5 0 0 0 12 .8Z" />
            </svg>
          </a>
        </div>
      </div>
    </header>
    <main className="container">
      <div className="intro">
        <div>
          <h1>{isAudit ? "Selector Auditor & Drift Healer" : "Flaky Report Triage"}</h1>
          <p>{isAudit ? "Check selector stability and find reliable replacements across HTML snapshots."
            : "Inspect retries, group likely causes and prioritize fixes for failing tests."}</p>
        </div>
        <button className="how" onClick={() => setHelp(true)}><CircleHelp />How it works</button>
      </div>
      <div className="presets" aria-label="Quick presets" role="group">
        <span><Zap />Quick presets</span>
        {presets.map(({ id, label, icon: Icon, active, load }) =>
          <button key={id} className={"preset " + id} data-testid={"preset-" + id} aria-pressed={active} onClick={load}>
            <Icon />{label}
          </button>)}
      </div>
      <div role="tabpanel" id="audit-workspace" aria-labelledby="audit-tab" hidden={!isAudit}>
        {isAudit && <Auditor state={audit} />}
      </div>
      <div role="tabpanel" id="triage-workspace" aria-labelledby="triage-tab" hidden={isAudit}>
        {!isAudit && <Triage state={triage} />}
      </div>
      <footer><LockKeyhole />Your inputs stay in this browser.</footer>
    </main>
    {help && <Modal title="How it works" close={() => setHelp(false)}>
      <div className="guide">
        <h3>Audit a selector</h3>
        <p>Choose CSS or XPath, paste the selector and its original HTML, then run the audit. The breakdown shows how each rule affects stability. Check that the selector matches exactly one element.</p>
        <h3>Check for drift</h3>
        <p>Add a second snapshot to compare identifying features. A unique match can still point to a different control. FlakeGuard withholds a repair if the evidence is weak or ambiguous.</p>
        <h3>Triage a test report</h3>
        <p>Choose Playwright JSON or JUnit XML and paste or upload a report. Expand a test to inspect its attempts. Cause hints are starting points for investigation.</p>
        <p>Analysis uses the supplied snapshots only. Scripts, frames and shadow roots are not evaluated. Presets replace the inputs in their workspace.</p>
        <button className="primary" onClick={() => setHelp(false)}>Back to workspace <ChevronRight /></button>
      </div>
    </Modal>}
  </div>;
}

class WorkspaceBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="app">
      <section className="container card card-content" role="alert">
        <h1>FlakeGuard couldn’t display this workspace</h1>
        <p>Reset to the sample inputs to try again. This clears unsaved edits in both tabs.</p>
        <button type="button" className="primary" autoFocus onClick={() => this.setState({ failed: false })}>
          Reset workspace
        </button>
      </section>
    </main>;
  }
}

createRoot(document.getElementById("root")!).render(<WorkspaceBoundary><App /></WorkspaceBoundary>);
