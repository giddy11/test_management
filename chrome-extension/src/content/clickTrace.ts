// src/content/clickTrace.ts
// Code-to-browser traceability (FR-20261208-424): what's behind a clicked
// element, read in the page's own world (pageHook.ts) from the bookkeeping the
// frameworks keep on DOM nodes, which is also what the React and Vue devtools
// read:
//   - React: the fiber on the node (__reactFiber$…, __reactInternalInstance$…
//     before React 17). The handler is the nearest onClick-like prop; the
//     element's place in the source is the fiber's _debugSource (React 16–18
//     development builds) or the first app frame of its _debugStack (React 19),
//     which is a script position until the report page maps it; the
//     components are the function/class fibers above it.
//   - Vue 3: the element's __vueParentComponent and its parents (type.__file
//     in development builds), and the handler from the element's event
//     invokers (_vei).
//   - Vue 2: the element's __vue__ instance and its $parent chain.
// Only names and source locations: never props, state or text. Production
// builds usually have short names and no files; then the names are what there
// is. Any failure gives no trace: this must never break the page.
import type { ClickTrace } from "../shared/types";

const MAX_COMPONENTS = 6;
const MAX_DEPTH = 400; // fibers walked up at most
const HANDLER_PROPS = ["onClick", "onClickCapture", "onPointerDown", "onMouseDown", "onPointerUp", "onMouseUp", "onSubmit", "onChange"];
const VUE_EVENTS = ["onClick", "onPointerdown", "onMousedown", "onPointerup", "onMouseup", "onSubmit", "onChange"];

type AnyRecord = Record<string, unknown>;

const fnName = (f: unknown): string => {
  const name = typeof f === "function" ? f.name.replace(/^bound /, "") : "";
  return name && name.length <= 80 ? name : "(anonymous)";
};

const cleanName = (n: unknown): string => (typeof n === "string" ? n.trim().slice(0, 80) : "");

// "/src/a.tsx?t=1" → "/src/a.tsx"; a script address keeps its host until it's mapped.
const cleanPath = (p: string) => p.replace(/[?#].*$/, "").slice(0, 400);

// ── React ────────────────────────────────────────────────────────────────────

function reactFiber(el: Element): AnyRecord | null {
  for (let node: Element | null = el, i = 0; node && i < 30; node = node.parentElement, i++) {
    const key = Object.keys(node).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    if (key) return (node as unknown as AnyRecord)[key] as AnyRecord;
  }
  return null;
}

function reactName(type: unknown): string {
  if (typeof type === "function") return cleanName((type as { displayName?: string }).displayName) || cleanName(type.name);
  if (type && typeof type === "object") {
    const t = type as AnyRecord;
    // forwardRef ({render}), memo ({type}), context and lazy have no useful name of their own.
    return cleanName(t.displayName) || (t.render ? reactName(t.render) : "") || (t.type ? reactName(t.type) : "");
  }
  return "";
}

// React 19: the stack where the element was created. The first frame outside
// React and node_modules is the JSX in the app's code.
const FRAME = /\bat (?:.+? \()?([^\s()]+?):(\d+):(\d+)\)?\s*$/;
function jsxFromStack(stack: unknown): ClickTrace["source"] | undefined {
  if (typeof stack !== "string") return undefined;
  for (const line of stack.split("\n").slice(1, 15)) {
    const m = FRAME.exec(line.trim());
    if (!m || /node_modules|\/\.vite\/deps\/|react-(?:dom|jsx)|react\.development|chrome-extension:/i.test(m[1]!)) continue;
    return { path: cleanPath(m[1]!), line: Number(m[2]), column: Number(m[3]), bundled: true };
  }
  return undefined;
}

function reactTrace(el: Element): ClickTrace | null {
  let fiber = reactFiber(el);
  if (!fiber) return null;
  const trace: ClickTrace = { framework: "react", components: [] };
  // The fiber of the element itself (or its nearest host parent) says where it's written.
  const host = fiber;
  const debugSource = host._debugSource as { fileName?: string; lineNumber?: number; columnNumber?: number } | undefined;
  if (debugSource?.fileName) {
    trace.source = { path: cleanPath(debugSource.fileName), ...(debugSource.lineNumber ? { line: debugSource.lineNumber } : {}), ...(debugSource.columnNumber ? { column: debugSource.columnNumber } : {}) };
  } else {
    const stack = (host._debugStack as { stack?: unknown } | undefined)?.stack;
    const fromStack = jsxFromStack(stack);
    if (fromStack) trace.source = fromStack;
  }
  for (let depth = 0; fiber && depth < MAX_DEPTH; fiber = fiber.return as AnyRecord | null, depth++) {
    if (!trace.handler) {
      const props = fiber.memoizedProps as AnyRecord | null;
      if (props && typeof props === "object") {
        const event = HANDLER_PROPS.find((p) => typeof props[p] === "function");
        if (event) trace.handler = { event, name: fnName(props[event]) };
      }
    }
    if (typeof fiber.type !== "string") {
      const name = reactName(fiber.type);
      if (name && trace.components[trace.components.length - 1]?.name !== name) trace.components.push({ name });
      if (trace.components.length >= MAX_COMPONENTS) break;
    }
  }
  return trace.handler || trace.source || trace.components.length ? trace : null;
}

// ── Vue ──────────────────────────────────────────────────────────────────────

const vueFileName = (file: unknown) => (typeof file === "string" ? (file.split(/[\\/]/).pop() ?? "").replace(/\.vue$/, "") : "");

function vue3Trace(el: Element): ClickTrace | null {
  let instance: AnyRecord | null = null;
  let handler: ClickTrace["handler"];
  for (let node: Element | null = el, i = 0; node && i < 30; node = node.parentElement, i++) {
    const n = node as unknown as AnyRecord;
    if (!handler && n._vei && typeof n._vei === "object") {
      const invokers = n._vei as AnyRecord;
      const event = VUE_EVENTS.find((e) => invokers[e]);
      if (event) {
        const value = (invokers[event] as { value?: unknown }).value;
        handler = { event, name: fnName(Array.isArray(value) ? value[0] : value) };
      }
    }
    if (!instance && n.__vueParentComponent) instance = n.__vueParentComponent as AnyRecord;
    if (instance && handler) break;
  }
  if (!instance) return null;
  const trace: ClickTrace = { framework: "vue", ...(handler ? { handler } : {}), components: [] };
  for (let i = 0; instance && i < 50 && trace.components.length < MAX_COMPONENTS; instance = instance.parent as AnyRecord | null, i++) {
    const type = (instance.type ?? {}) as AnyRecord;
    const file = typeof type.__file === "string" ? cleanPath(type.__file) : undefined;
    const name = cleanName(type.name) || cleanName(type.__name) || vueFileName(type.__file);
    if (!name) continue;
    trace.components.push({ name, ...(file ? { file } : {}) });
  }
  const own = trace.components.find((c) => c.file);
  if (own?.file) trace.source = { path: own.file };
  return trace.handler || trace.components.length ? trace : null;
}

function vue2Trace(el: Element): ClickTrace | null {
  let vm: AnyRecord | null = null;
  for (let node: Element | null = el, i = 0; node && i < 30 && !vm; node = node.parentElement, i++) vm = ((node as unknown as AnyRecord).__vue__ as AnyRecord) ?? null;
  if (!vm) return null;
  const trace: ClickTrace = { framework: "vue2", components: [] };
  for (let i = 0; vm && i < 50 && trace.components.length < MAX_COMPONENTS; vm = vm.$parent as AnyRecord | null, i++) {
    const options = (vm.$options ?? {}) as AnyRecord;
    const file = typeof options.__file === "string" ? cleanPath(options.__file) : undefined;
    const name = cleanName(options.name) || cleanName(options._componentTag) || vueFileName(options.__file);
    if (!name) continue;
    trace.components.push({ name, ...(file ? { file } : {}) });
  }
  const own = trace.components.find((c) => c.file);
  if (own?.file) trace.source = { path: own.file };
  return trace.components.length ? trace : null;
}

/** What's behind the clicked element, or null when the page isn't React or Vue (or it can't tell). */
export function traceClick(target: EventTarget | null): ClickTrace | null {
  try {
    const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
    if (!el) return null;
    return reactTrace(el) ?? vue3Trace(el) ?? vue2Trace(el);
  } catch {
    return null;
  }
}
