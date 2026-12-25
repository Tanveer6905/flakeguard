import { useState } from "react";
import { ChartNoAxesColumn, CheckCircle2, ChevronDown, CodeXml, Crosshair, Play, Sparkles, Trash2, XCircle } from "lucide-react";
import { auditSelector, sizeMessage, tooLarge, type CandidateLocator, type DriftHealingResult, type Outputs } from "../core";
import { CopyButton, Diagnostics, Editor, useWorkspace } from "./shared";
import { drift, type AuditDraft } from "./presets";

export function useAuditor() {
  return useWorkspace(drift, (draft: AuditDraft) => auditSelector({
    html: draft.before,
    updatedHtml: draft.after || undefined,
    selector: { kind: draft.kind, value: draft.selector },
  }));
}

const statuses = {
  healed: "Drift healed", unchanged: "Unchanged", ambiguous: "Ambiguous",
  insufficient: "Unverified", "invalid-original": "Invalid original",
};

const advice = {
  healed: "", unchanged: "",
  ambiguous: "Several elements have similar identity scores. Add distinguishing attributes or more surrounding HTML.",
  insufficient: "No unique replacement could be verified. Check the target’s label, role and stable attributes.",
  "invalid-original": "The original selector must match exactly one element in Before HTML.",
};

function Matches({ label, count }: { label: string; count: number }) {
  return <div className="matches" data-testid={"matches-" + label.toLowerCase()}>
    <span>{label}</span>
    {count === 1 ? <CheckCircle2 className="green" /> : <XCircle className="red" />}
    <strong>{count} {count === 1 ? "match" : "matches"}</strong>
  </div>;
}

function Score({ original, healing }: { original: CandidateLocator; healing?: DriftHealingResult }) {
  const [open, setOpen] = useState(false);
  const { score, factors, matchCount } = original;
  return <div className="score-block">
    <div className="score-line">
      <div className="gauge" data-testid="stability-score" role="meter" aria-valuemin={0}
        aria-valuemax={100} aria-valuenow={score} aria-label="Selector stability">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="45" />
          <circle cx="50" cy="50" r="45" pathLength="100" strokeDasharray={score + " 100"}
            transform="rotate(-90 50 50)" stroke={score === 100 ? "var(--green)" : "var(--orange)"} />
        </svg>
        <strong>{score}</strong><span>/ 100</span>
      </div>
      <div className="score-title">
        <h3>Stability score</h3>
        <button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}
          aria-controls="breakdown" data-testid="score-breakdown-toggle">
          {open ? "Hide" : "View"} breakdown <ChevronDown className={open ? "up" : ""} />
        </button>
      </div>
      <section className="match-check" aria-label="Original selector uniqueness">
        <Matches label="Before" count={matchCount} />
        {healing && <Matches label="After" count={healing.updatedMatchCount} />}
      </section>
    </div>
    <div id="breakdown" data-testid="score-breakdown" hidden={!open}>
      {factors.map(factor => <div className="factor" key={factor.rule}>
        <span>{factor.explanation.replace(/^1 matching elements$/, "1 matching element").replace(/^1 path links$/, "1 path link")}</span>
        <strong className={factor.points < 0 ? "red" : "green"}>{factor.points > 0 && "+"}{factor.points}</strong>
      </div>)}
    </div>
  </div>;
}

function CopyFormats({ outputs }: { outputs: Outputs }) {
  return <div className="copy-formats">
    {([["playwrightTs", "Playwright", "playwright"], ["seleniumJava", "Selenium Java", "selenium"], ["css", "CSS", "css"]] as const)
      .map(([key, label, id]) => {
        const value = outputs[key];
        return typeof value === "string" ? <CopyButton key={key} label={label} id={id} value={value} /> : null;
      })}
  </div>;
}

function Replacements({ healing }: { healing: DriftHealingResult }) {
  const [all, setAll] = useState(false);
  const candidates = healing.candidates[0]?.locators ?? [];
  if (!candidates.length) return null;
  return <section className="ranked" data-testid="ranked-candidates">
    <div className="section-heading">
      <h3>Ranked candidates <span className="count">{candidates.length}</span></h3>
      <span>Stability</span>
    </div>
    {(all ? candidates : candidates.slice(0, 3)).map(({ score, outputs }, i) => {
      const value = outputs.css;
      return typeof value === "string" && <div key={value} className="candidate">
        <span className="rank">{i + 1}</span>
        <code>{value}</code>
        <div className="meter"><span style={{ width: score + "%" }} /></div>
        <strong>{score}</strong>
        <CopyButton value={value} id={"candidate-" + (i + 1)} />
      </div>;
    })}
    {candidates.length > 3 && <button className="more link" onClick={() => setAll(!all)} aria-expanded={all}>
      {all ? "Show fewer" : "Show all " + candidates.length + " candidates"}<ChevronDown className={all ? "up" : ""} />
    </button>}
  </section>;
}

function AuditDetails({ value }: { value: CandidateLocator | DriftHealingResult }) {
  const healing = "original" in value ? value : undefined;
  const original = "original" in value ? value.original : value;
  const output = healing ? healing.verified : original;
  const winner = healing?.candidates[0];
  return <>
    <Score original={original} healing={healing} />
    {output && typeof output.outputs.css === "string" ? <section className="verified" data-testid="verified-locator">
      <div className="section-heading">
        <h3><Sparkles />{healing?.status === "healed" ? "Healed selector" : "Verified locator"}</h3>
        <span className="green"><CheckCircle2 /> Unique</span>
      </div>
      <code className="replacement">{output.outputs.css}</code>
      {winner && <details className="evidence" data-testid="identity-evidence">
        <summary>{winner.evidence.map(f => f.explanation).join(" · ")}</summary>
        <p>Target element #{winner.documentIndex} in After HTML · Identity {winner.identityScore}/100</p>
        {winner.evidence.map(f => <div key={f.rule}>{f.explanation} (+{f.points})</div>)}
      </details>}
      <CopyFormats outputs={output.outputs} />
    </section> : <div className="notice" data-testid="unverified">
      {output && typeof output.outputs.css !== "string" ? output.outputs.css.unsupported
        : healing && advice[healing.status]}
    </div>}
    {healing && <Replacements healing={healing} />}
    {healing && !healing.verified && healing.candidates.slice(0, 3).filter(t => t.identityScore > 0)
      .map(t => <p className="evidence" key={t.documentIndex}>Element {t.documentIndex} · Identity {t.identityScore}/100
        {" — "}{t.evidence.map(f => f.explanation).join(", ")}</p>)}
  </>;
}

export function Auditor({ state }: { state: ReturnType<typeof useAuditor> }) {
  const { draft, result, edit, clear, rejectInput, run, revision } = state;
  const healing = result?.ok && "original" in result.value ? result.value : null;
  return <div className="workspace">
    <form className="card inputs" onSubmit={e => { e.preventDefault(); run(); }}>
      <header className="card-head">
        <h2><CodeXml /> Selector input</h2>
        <button type="button" className="subtle" data-testid="clear-audit"
          onClick={() => clear({ kind: "css", selector: "", before: "", after: "" })}>
          <Trash2 /> Clear
        </button>
      </header>
      <div className="card-content">
        <div>
          <label htmlFor="selector">Selector</label>
          <div className="selector-field">
            <div className="select-wrap">
              <select aria-label="Selector type" data-testid="selector-type" value={draft.kind}
                onChange={e => edit({ kind: e.target.value === "css" ? "css" : "xpath" })}>
                <option value="css">CSS</option><option value="xpath">XPath</option>
              </select>
              <ChevronDown />
            </div>
            <input id="selector" data-testid="selector-input" spellCheck={false} autoComplete="off"
              placeholder={draft.kind === "css" ? ".checkout > button" : "//button"}
              value={draft.selector} onChange={e => tooLarge(e.target.value, "selector")
                ? rejectInput("selector", sizeMessage("selector")) : edit({ selector: e.target.value })} />
          </div>
        </div>
        <Editor key={"before-" + state.generation} setUploads={state.setUploads} label="Before HTML" id="before-html" language="html" value={draft.before}
          placeholder="Paste the original HTML" onError={rejectInput} onChange={before => edit({ before })} />
        <Editor key={"after-" + state.generation} setUploads={state.setUploads} label="After HTML" optional id="after-html" language="html" value={draft.after}
          placeholder="Paste updated HTML to check for drift" onError={rejectInput} onChange={after => edit({ after })} />
        {result && !result.ok && <Diagnostics error issues={result.diagnostics} />}
        <button className="primary" type="submit" disabled={!!state.uploads} data-testid="run-audit"><Play fill="currentColor" /> Run audit</button>
      </div>
    </form>
    <section className="card results" data-testid="audit-results" aria-label="Audit results">
      <header className="card-head">
        <h2><ChartNoAxesColumn /> Audit results</h2>
        {healing && <span data-testid="healing-status" className={"badge " + (healing.verified ? "success" : "caution")}>
          {healing.verified && <CheckCircle2 />}{statuses[healing.status]}
        </span>}
      </header>
      <span className="sr" role="status" aria-atomic="true" data-testid="audit-status">
        {result?.ok && <span key={revision}>Audit complete. {healing ? statuses[healing.status] : "Selector evaluated."}</span>}
      </span>
      {result?.ok ? <div className="card-content" key={revision}>
        <Diagnostics issues={result.warnings} />
        <AuditDetails value={result.value} />
      </div> : <div className="empty"><Crosshair /><h3>{result ? "Check the input" : "Ready to audit"}</h3>
        <p>Run an audit to check stability and matching elements.</p></div>}
    </section>
  </div>;
}
