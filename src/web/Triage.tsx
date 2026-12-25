import { Activity, ChartNoAxesColumn, FileText, ListChecks, Play, Trash2 } from "lucide-react";
import { triageReport, type CauseHint, type FlakyReportInput, type TestRecord, type TriageSummary } from "../core";
import { Diagnostics, Editor, useWorkspace } from "./shared";
import { reports } from "./presets";

export function useTriage() {
  return useWorkspace<FlakyReportInput, TriageSummary>(reports["playwright-json"], triageReport);
}

const actions = {
  selector: "Compare the failing locator against both snapshots in Selector Auditor.",
  network: "Check the failing request and service availability before retrying.",
  environment: "Inspect worker exits, browser logs and memory use on the runner.",
  assertion: "Compare the expected and actual values using the failing test data.",
  timeout: "Inspect the last awaited action and check whether its readiness condition was met.",
  unknown: "Inspect the attempt log and reproduce the test in the same environment.",
};

function Priorities({ tests }: { tests: TestRecord[] }) {
  const groups = new Map<CauseHint["category"], TestRecord[]>();
  // Show unresolved failures first, then recoveries and uncertain results.
  for (const outcome of ["unresolved", "flaky", "unknown"]) {
    for (const test of tests) {
      if (test.outcome !== outcome) continue;
      const category = test.cause?.category ?? "unknown";
      const group = groups.get(category) ?? [];
      group.push(test);
      groups.set(category, group);
    }
  }
  return <section data-testid="prioritized-fixes">
    <h3><ListChecks /> Prioritized fixes</h3>
    <p className="hint">Grouped by likely cause, with unresolved failures first.</p>
    {!groups.size && <p>No failing or uncertain tests to investigate.</p>}
    <ol className="fixes" data-testid="cause-groups">
      {[...groups].map(([cause, items]) => <li key={cause}>
        <details>
          <summary><span className="cause">{cause}</span> <span className="count">{items.length}</span></summary>
          <ul>{items.map((item, index) => <li key={index}>{item.title} · {item.outcome}
            {item.cause?.evidence && <code> {item.cause.evidence}</code>}</li>)}</ul>
        </details>
        <p>{actions[cause]}</p>
      </li>)}
    </ol>
  </section>;
}

function Summary({ data }: { data: TriageSummary }) {
  const { counts, tests, runErrors, total } = data;
  return <>
    {runErrors.length > 0 && <div className="notice error" role="alert"><div>
      <strong>Run errors</strong>{runErrors.map((error, i) => <p key={i}>{error}</p>)}
    </div></div>}
    {total > 0 && <>
      <div className="metrics" data-testid="triage-summary">
        <div><span>Total tests</span><strong>{total}</strong></div>
        <div><span>Passed</span><strong className="green">{counts.passed}</strong></div>
        <div><span>Flaky</span><strong className="amber" data-testid="flaky-count">{counts.flaky}</strong></div>
        <div><span>Unresolved</span><strong className="red" data-testid="unresolved-count">{counts.unresolved}</strong></div>
      </div>
      <div className="counts">Skipped {counts.skipped} · Expected failures {counts.expectedFailure} · Unknown {counts.unknown}</div>
      <p className="hint">Flaky tests recovered on retry. Unresolved failures are possible regressions and need investigation.</p>
      <Priorities tests={tests} />
      <section className="records" data-testid="test-records">
        <h3>Test attempts</h3>
        {tests.map((test, i) => <details key={i}>
          <summary><span>{test.title}</span><span className={"outcome " + test.outcome}>{test.outcome}</span></summary>
          <p className="hint">{test.identity.flat().filter(item => typeof item === "string" && item && item !== test.title).join(" / ")}</p>
          {test.attempts.map(a => <div className="attempt" key={a.ordinal}>
            <strong>#{a.ordinal + 1} · {a.sourceStatus}</strong>
            {a.durationMs !== null && " · " + a.durationMs + " ms"}
            {a.errors.map((message, n) => <pre key={n}>{message}</pre>)}
          </div>)}
        </details>)}
      </section>
    </>}
  </>;
}

export function Triage({ state }: { state: ReturnType<typeof useTriage> }) {
  const { draft, edit, clear, rejectInput, result, run, revision } = state;
  return <div className="workspace">
    <form className="card inputs" onSubmit={e => { e.preventDefault(); run(); }}>
      <header className="card-head">
        <h2><FileText /> Report input</h2>
        <button className="subtle" type="button" data-testid="clear-report" onClick={() => clear({ ...draft, content: "" })}>
          <Trash2 /> Clear
        </button>
      </header>
      <div className="card-content">
        <fieldset>
          <legend>Report format</legend>
          <div className="formats" data-testid="report-format">
            {(["playwright-json", "junit-xml"] as const).map(format =>
              <label key={format}>
                <input className="sr" type="radio" name="format" value={format} data-testid={"format-" + format}
                  checked={draft.format === format} onChange={() => edit({ format })} />
                {format === "playwright-json" ? "Playwright JSON" : "JUnit XML"}
              </label>)}
          </div>
        </fieldset>
        <Editor key={draft.format + state.generation} setUploads={state.setUploads} label="Report content" id="report-input"
          onError={rejectInput} language={draft.format === "junit-xml" ? "xml" : "json"}
          placeholder="Paste a report or upload a JSON or XML file" value={draft.content}
          onChange={(content, file) => {
            const format = file?.toLowerCase().endsWith(".xml") ? "junit-xml"
              : file?.toLowerCase().endsWith(".json") ? "playwright-json" : draft.format;
            edit({ format, content });
          }} />
        {result && !result.ok && <Diagnostics error issues={result.diagnostics} />}
        <button type="submit" disabled={!!state.uploads} className="primary" data-testid="run-triage"><Play fill="currentColor" /> Run triage</button>
      </div>
    </form>
    <section className="card results" data-testid="triage-results" aria-label="Triage results">
      <header className="card-head"><h2><ChartNoAxesColumn /> Triage results</h2></header>
      <span className="sr" role="status" aria-atomic="true" data-testid="triage-status">
        {result?.ok && <span key={revision}>Triage complete. {result.value.total} tests.</span>}
      </span>
      {result?.ok ? <div className="card-content" key={revision}>
        <Diagnostics issues={result.warnings} />
        <Summary data={result.value} />
      </div> : <div className="empty"><Activity /><h3>{result ? "Check the report" : "Ready to triage"}</h3>
        <p>Run triage to review failures and retries.</p></div>}
    </section>
  </div>;
}
