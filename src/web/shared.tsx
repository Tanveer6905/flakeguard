import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Copy, Expand, FileUp, X } from "lucide-react";
import { inputBytes, sizeMessage, tooLarge, type Diagnostic, type Result } from "../core";

export function useWorkspace<D extends object, T>(initial: D, analyze: (draft: D) => Result<T>) {
  const [draft, setDraft] = useState(initial);
  const [result, setResult] = useState<Result<T> | null>(() => analyze(initial));
  const [revision, setRevision] = useState(0);
  // Only a clear or preset replaces the editors and cancels outstanding reads.
  const [generation, setGeneration] = useState(0);
  const [uploads, setUploads] = useState(0);
  function edit(patch: Partial<D>) {
    setDraft(previous => ({ ...previous, ...patch }));
    setResult(null);
  }
  function clear(next: D) {
    edit(next);
    setGeneration(n => n + 1);
  }
  function rejectInput(field: string, message: string) {
    setResult({ ok: false, diagnostics: [{ field, message, code: "INPUT_REJECTED" }] });
  }
  function run(preset?: D) {
    if (preset) {
      setDraft(preset);
      setGeneration(n => n + 1);
    } else if (uploads) return;
    setResult(analyze(preset ?? draft));
    setRevision(n => n + 1);
  }
  return { draft, result, revision, generation, edit, clear, rejectInput, run, uploads, setUploads };
}

const fieldLabels: Record<string, string> = {
  html: "Before HTML", updatedHtml: "After HTML", content: "Report", selector: "Selector",
};

export function Diagnostics({ issues, error = false }: { issues: Diagnostic[]; error?: boolean }) {
  if (!issues.length) return null;
  return <div className={"notice" + (error ? " error" : "")} role={error ? "alert" : "status"}
    data-testid={error ? "input-errors" : "warnings"}>
    <AlertTriangle size={17} />
    <div>{issues.map((issue, i) => <p key={i}>
      <strong>{fieldLabels[issue.field] ?? issue.field}
        {issue.line && " · line " + issue.line}{issue.column && ", column " + issue.column}
      </strong>
      {" — "}{issue.message}
    </p>)}</div>
  </div>;
}

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>("input, textarea")?.focus();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} aria-label={title} onCancel={close}
    onClick={e => { if (e.target === dialog.current) close(); }}>
    <div className="dialog-body">
      <header className="card-head">
        <h2>{title}</h2>
        <button type="button" className="icon" aria-label="Close" onClick={close}><X /></button>
      </header>
      {children}
    </div>
  </dialog>;
}

export function CopyButton({ value, label, id }: { value: string; label?: string; id: string }) {
  const [status, setStatus] = useState<"ready" | "copied" | "failed">("ready");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("ready"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return <>
    <button type="button" className={label ? "copy" : "icon"} data-testid={"copy-" + id}
      aria-label={"Copy " + (label ?? value)} title={value} onClick={copy}>
      {status === "copied" ? <Check /> : <Copy />}
      {label && (status === "copied" ? "Copied" : label)}
    </button>
    <span className="sr" role="status">{status === "copied" && "Copied to clipboard"}</span>
    {status === "failed" && <Modal title="Copy manually" close={() => setStatus("ready")}>
      <input aria-label="Locator" className="manual" readOnly value={value} autoFocus onFocus={e => e.target.select()} />
    </Modal>}
  </>;
}

type EditorProps = {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  optional?: boolean;
  language: "html" | "json" | "xml";
  onChange: (value: string, fileName?: string) => void;
  onError: (field: string, message: string) => void;
  setUploads: React.Dispatch<React.SetStateAction<number>>;
};

// Cosmetic tokens only. The textarea always holds the original input.
function highlight(value: string) {
  return value.split(/("[^"\n]*"|'[^'\n]*'|<\/?[\w:-]+|(?<![\w:-])[\w:-]+(?==)|\/?>)/g).map((token, i) => {
    if (i % 2 === 0) return token;
    const color = /^["']/.test(token) ? "literal" : /[<>]/.test(token) ? "tag" : "attribute";
    return <span key={i} className={color}>{token}</span>;
  });
}

function CodeField({ id, value, label, language, onChange, placeholder }: EditorProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const color = value.length <= 50000;
  const lines = color ? value.split("\n").map((_, i) => i + 1).join("\n") : "";
  function syncScroll() {
    if (!input.current || !mirror.current || !gutter.current) return;
    const { scrollLeft, scrollTop, clientWidth, clientHeight } = input.current;
    // Match the editable viewport even on systems with non-overlay scrollbars.
    mirror.current.style.width = clientWidth + "px";
    mirror.current.style.height = gutter.current.style.height = clientHeight + "px";
    mirror.current.scrollTop = gutter.current.scrollTop = scrollTop;
    mirror.current.scrollLeft = scrollLeft;
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(syncScroll);
    observer.observe(input.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(syncScroll, [value]);
  return <div className={"code-field" + (color ? " colored" : "")}>
    {color && <>
      <pre ref={gutter} className="gutter" aria-hidden="true">{lines}</pre>
      <pre ref={mirror} className="mirror" aria-hidden="true">{highlight(value)}{"\n"}</pre>
    </>}
    <textarea ref={input} id={id} data-testid={id} aria-label={label} placeholder={placeholder} value={value}
      spellCheck={false} autoCapitalize="off" wrap="off" onChange={e => onChange(e.target.value)}
      onPaste={event => {
        const text = event.clipboardData.getData("text/plain");
        if (tooLarge(text, language === "html" ? "html" : "report")) {
          event.preventDefault();
          onChange(text);
        }
      }} onScroll={syncScroll} />
  </div>;
}

export function Editor(props: EditorProps) {
  const { id, label, language, optional, onChange, onError, setUploads } = props;
  const kind = language === "html" ? "html" : "report";
  const [expanded, setExpanded] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const pending = useRef<File | null>(null);
  function cancel() {
    if (pending.current) setUploads(n => n - 1);
    pending.current = null;
  }
  useLayoutEffect(() => cancel, [setUploads]);
  function fail(message: string) {
    cancel();
    setExpanded(false);
    onError(label, message);
  }
  function change(value: string, fileName?: string) {
    cancel();
    if (tooLarge(value, kind)) return fail(sizeMessage(kind));
    if (fileName && !value.trim()) return fail("The selected file is empty.");
    onChange(value, fileName);
  }
  async function load(file: File) {
    if (file.size > inputBytes[kind]) return fail(sizeMessage(kind));
    if (!pending.current) setUploads(n => n + 1);
    pending.current = file;
    // Invalidate the previous analysis while reading, without erasing other edits.
    onChange(props.value);
    try {
      const value = await file.text();
      if (pending.current === file) change(value.replace(/\r\n?/g, "\n"), file.name);
    } catch {
      if (pending.current === file) fail("Could not read " + file.name + ". Choose a readable text file.");
    }
  }
  return <div className="editor">
    <div className="field-heading">
      <label htmlFor={id}>{label}{optional && <small>Optional</small>}</label>
      <input type="file" ref={upload} data-testid={id + "-file"} hidden
        accept={language === "html" ? ".html,.htm,text/html" : ".json,.xml,application/json,application/xml,text/xml"}
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void load(file);
        }} />
      <button type="button" className="icon" title={"Upload " + label} aria-label={"Upload " + label}
        data-testid={"upload-" + id} onClick={() => upload.current?.click()}><FileUp /></button>
      <button type="button" className="icon" title={"Expand " + label} aria-label={"Expand " + label}
        onClick={() => setExpanded(true)}><Expand /></button>
    </div>
    <CodeField {...props} onChange={change} />
    {expanded && <Modal title={label} close={() => setExpanded(false)}>
      <CodeField {...props} id={id + "-expanded"} onChange={change} />
    </Modal>}
  </div>;
}
