import { last } from "lib0/array";
import { max } from "lib0/math";
import {
    Dynamics,
    GrammarCombinator,
    GrammarOpDef,
    Locals,
    opDefs,
    OpMemo,
} from "./combinator";
import { die, rule } from "./combinatorFactory";
import { CompletionCollector, Expected, OpContext } from "./context";
import { CSTNode } from "./cst";
import { Grammar } from "./grammar";
import { Span } from "./span";

/**
 * Memoization key: `<start index>#<grammar path>`. The path of a nested
 * combinator is built from rule names plus `/`-separated child indices, so the
 * same combinator reached through different rules memoizes separately.
 */
export type MemoLoc = `${number}#${string}`;
const toMemoLoc = (path: string, index: number): MemoLoc => `${index}#${path}`;

/**
 * A failed match. This doesn't actually show up in a failed parse, it is only
 * used internally by the parsing machinery. If you manage to get an instance of
 * this out of the parsing machinery, report it as a bug!
 */
export class MatchFail {
    constructor(
        /** Index where the failure occurred (used for error reporting) */
        readonly i: number,
        /** Remaining cut depth (Infinity for {@link die}) */
        readonly cut: number,
        /** The combinator that failed to match. */
        readonly expected: GrammarCombinator<any, any>,
    ) {}
}

/**
 * Internal to the parsing machinery.
 *
 * Warth-style left-recursion state for one input position.
 */
interface Head {
    /** Rule whose seed is being grown */
    path: string;
    /** Set of rules that participated in the recursive cycle */
    involved: Set<string>;
    /** Subset still to re-evaluate in the current growth pass */
    eval: Set<string>;
}

/**
 * One in-progress invocation on the left-recursion stack (a linked list via
 * `next`)
 */
class LR<T> {
    constructor(
        readonly path: string,
        /**
         * Starts as a failure and is replaced by successively longer matches
         * while the left recursion grows
         */
        public seed: CSTNode<T> | MatchFail,
        /** Set once this invocation turns out to be part of a recursive cycle */
        public head: Head | undefined,
        readonly next: LR<T> | undefined,
    ) {}
}

/**
 * The memo table for a parse: results (a CST node, a failure, or an in-progress
 * LR) by `MemoLoc`. A caller may pass one in to reuse it across parses, but it
 * must be cleared whenever the grammar changes.
 */
export type Memo<T> = {
    [x in MemoLoc]: CSTNode<T> | MatchFail | LR<T>;
} & {
    __operators?: OpMemo;
    __donors?: WeakSet<CSTNode<T>>;
};

/**
 * Bounds on the work one parse may do, so that a pathological input (or a
 * pathological grammar) fails with a {@link PathologicalError} instead of eating
 * all your RAM.
 */
export interface ParseOptions {
    /**
     * Maximum combinator invocations (every memoizing entry-point call, hits
     * included, so error-recovery probes count too; memo entries are therefore
     * bounded by this as well), plus work charged outside the entry point
     * (resolving combinator trees for memo keys). Pass `Infinity` to disable.
     *
     * @default 65536 + 1024 * (text.length - startIndex)
     */
    maxSteps?: number;
    /**
     * Maximum nesting depth of combinator invocation. Deeply nested input
     * recurses onto the Javascript call stack, so this also keeps the parse
     * from dying with a host stack-overflow error (which is reported as a
     * budget error too, if the host stack runs out first). Pass `Infinity` to
     * be limited only by the Javascript engine's call stack size.
     *
     * @default 2048
     */
    maxDepth?: number;
}

/**
 * A parse exceeded its work budget ({@link ParseOptions}): the input is too
 * complex for the grammar, or the grammar backtracks catastrophically on it.
 * Hosts should surface this as a syntax error at {@link span}. Before this is
 * thrown the memo passed to the parse is cleared (an aborted parse leaves
 * in-progress entries behind), so the memo is safe to reuse for the next
 * parse.
 */
export class PathologicalError extends Error {
    constructor(
        /** Which bound was exceeded. */
        readonly kind: "steps" | "depth",
        /** The bound that was exceeded. */
        readonly limit: number,
        /** Where the parse was when it gave up. */
        readonly span: Span,
        message: string,
    ) {
        super(message);
        this.name = this.constructor.name;
    }
}

/**
 * Parse text into a CST. The CST may contain error nodes if there were syntax
 * errors.
 *
 * @throws - {@link PathologicalError} If the parse exceeds its work budget (see
 *   {@link ParseOptions}).
 */
export const parseToCST = <R extends string>(
    text: string,
    filename: Readonly<URL>,
    startIndex: number,
    startRule: R,
    grammar: Grammar<R>,
    recoverNodeType: R,
    errorType: R = "BAD" as any,
    memo: Memo<R> = {},
    collector?: CompletionCollector,
    options?: ParseOptions,
): CSTNode<R> => {
    const remaining = max(0, text.length - startIndex);
    const maxSteps = options?.maxSteps ?? 65536 + 1024 * remaining;
    const maxDepth = options?.maxDepth ?? 2048;
    if (!(maxSteps > 0))
        // not <= since NaN <= 0 is false
        throw new RangeError("maxSteps must be positive, got " + maxSteps);
    if (!(maxDepth > 0))
        // ditto
        throw new RangeError("maxDepth must be positive, got " + maxDepth);
    let steps = 0;
    let depth = 0;
    const heads: (Head | undefined)[] = [];
    let lrStack: LR<R> | undefined;
    const cutStack: [number][] = [];
    const cutDepth = () => last(cutStack)?.[0] ?? 0;
    const consumeCut = () => {
        if (cutStack.length) last(cutStack)![0] = 0;
    };
    const snapshotCuts = (): readonly number[] =>
        cutStack.map((frame) => frame[0]);
    const restoreCuts = (saved: readonly number[]) => {
        for (let k = 0; k < saved.length; k++)
            (cutStack[k] ??= [] as any)[0] = saved[k]!;
        cutStack.length = saved.length;
    };
    const errorNode = (
        start: number,
        end: number,
        expected: GrammarCombinator<R, any>,
    ): CSTNode<R> => {
        // recovery is repairing the construct being parsed: completions
        // recorded from here on would be guesses (see CompletionCollector)
        if (collector && collector.suppressingDepth === 0)
            collector.recovered++;
        return new CSTNode(
            ctx.createSpan(start, end),
            errorType,
            [],
            false,
            null,
            text.slice(start, end),
            expected,
        );
    };
    const inCommittedScope = () => cutStack.some((f) => f[0] > 0);
    /**
     * Probe `node` at index `j`, restoring cut/LR state afterwards (probes are
     * speculative and don't log commits). Null if no progress was made
     */
    const probeAt = (
        path: string,
        node: GrammarCombinator<R, any>,
        j: number,
        locals: Locals<any>,
        dynamics: Dynamics,
    ): CSTNode<R> | null => {
        const savedCuts = snapshotCuts();
        const savedLR = lrStack;
        const savedRecovered = collector?.recovered ?? 0;
        if (collector) collector.suppressingDepth++;
        const probe = applyRule(path, node, j, locals, dynamics);
        if (collector) {
            collector.suppressingDepth--;
            collector.recovered = savedRecovered;
        }
        // restore cuts and LR stack
        restoreCuts(savedCuts);
        lrStack = savedLR;
        if (probe instanceof MatchFail) return null;
        if (probe.span.end <= j) return null;
        return probe;
    };
    const recover = (
        path: string,
        item: GrammarCombinator<R, any>,
        i: number,
        fail: MatchFail,
        children: CSTNode<R>[],
        locals: Locals<any>,
        dynamics: Dynamics,
    ): number => {
        if (i >= text.length) return i;
        for (let j = max(fail.i, i + 1); j <= text.length; j++) {
            const probe = probeAt(path, item, j, locals, dynamics);
            if (!probe) continue;
            children.push(errorNode(i, j, fail.expected), probe);
            return probe.span.end;
        }
        children.push(errorNode(i, text.length, fail.expected));
        return text.length;
    };
    const recoverChild = (
        path: string,
        child: GrammarCombinator<R, any>,
        i: number,
        fail: MatchFail,
        children: CSTNode<R>[],
        locals: Locals<any>,
        dynamics: Dynamics,
    ): number | null => {
        for (let j = i + 1; j <= text.length; j++) {
            const probe = probeAt(path, child, j, locals, dynamics);
            if (!probe) continue;
            children.push(
                new CSTNode(
                    ctx.createSpan(i, probe.span.end),
                    recoverNodeType,
                    [errorNode(i, j, fail.expected), probe],
                ),
            );
            return probe.span.end;
        }
        return null;
    };
    /**
     * Do the actual logic for the grammar node's operation, by dispatching to
     * its definition in the op table.
     */
    const callRule = (
        path: string,
        g: GrammarCombinator<R, any>,
        i: number,
        locals: Locals<any>,
        dynamics: Dynamics,
    ): CSTNode<R> | MatchFail => {
        depth++;
        if (depth > maxDepth) {
            depth--;
            throw new PathologicalError(
                "depth",
                maxDepth,
                ctx.createSpan(i, i < text.length ? i + 1 : i),
                "too much nesting in grammar",
            );
        }
        try {
            return (opDefs[g.op] as GrammarOpDef<unknown>).call(
                ctx,
                g,
                path,
                i,
                locals,
                dynamics,
            );
        } finally {
            depth--;
        }
    };
    /**
     * Links `l` and every LR above it on the stack into a single head,
     * recording their rules as involved in the recursive cycle.
     */
    const setupLeftRecursion = (path: string, l: LR<R>) => {
        l.head ??= { path, involved: new Set(), eval: new Set() };
        for (let s = lrStack; s && s.head !== l.head; s = s.next) {
            s.head = l.head;
            l.head.involved.add(s.path);
        }
    };
    /**
     * Grows the seed of a left-recursive rule: re-evaluates the rule body with
     * the current seed in the memo until a pass produces nothing longer,
     * memoizing each improvement.
     */
    const leftRecurse = (
        mPath: string,
        path: string,
        g: GrammarCombinator<R, any>,
        i: number,
        l: LR<R>,
        locals: Locals<any>,
        dynamics: Dynamics,
    ): CSTNode<R> | MatchFail => {
        if (l.head?.path !== mPath) return l.seed;
        const loc = toMemoLoc(mPath, i);
        memo[loc] = l.seed;
        if (l.seed instanceof MatchFail) return l.seed;
        // grow left recursion
        const head = l.head!;
        heads[i] = head;
        for (;;) {
            head.eval = new Set(head.involved);
            consumeCut();
            const ans = callRule(path, g, i, locals, dynamics);
            if (
                ans instanceof MatchFail ||
                ans.span.end <= (l.seed as CSTNode<R>).span.end
            )
                break;
            l.seed = ans;
            memo[loc] = ans;
        }
        heads[i] = undefined;
        return l.seed;
    };
    /**
     * Memo lookup with left-recursion bookkeeping: while a head is active at
     * this index, rules that are not part of its cycle fail synthetically, and
     * rules in its `eval` set are re-evaluated once instead of recalled.
     */
    const recall = (
        mPath: string,
        path: string,
        g: GrammarCombinator<R, any>,
        i: number,
        locals: Locals<any>,
        dynamics: Dynamics,
    ): CSTNode<R> | LR<R> | MatchFail | undefined => {
        const m = memo[toMemoLoc(mPath, i)];
        const h = heads[i];
        if (!h) return m as any;
        if (!m && mPath !== h.path && !h.involved.has(mPath))
            return new MatchFail(i, 0, g);
        if (h.eval.has(mPath)) {
            h.eval.delete(mPath);
            const ans = callRule(path, g, i, locals, dynamics);
            memo[toMemoLoc(mPath, i)] = ans;
            return ans;
        } else return m;
    };
    const chargeSteps = (n: number, i: number): void => {
        steps += n;
        if (steps > maxSteps)
            throw new PathologicalError(
                "steps",
                maxSteps,
                ctx.createSpan(i, i < text.length ? i + 1 : i),
                `exceeded ${maxSteps} step budget for ${remaining} character input`,
            );
    };
    /**
     * Memoizing entry point for matching `g` at index `i`: returns the memoized
     * result if there is one; otherwise evaluates `g` with a fresh LR on the
     * stack so that a recursive cycle, if any, is detected.
     */
    const applyRule = (
        path: string,
        g: GrammarCombinator<R, any>,
        i: number,
        locals: Locals<any>,
        dynamics: Dynamics,
    ): CSTNode<R> | MatchFail => {
        chargeSteps(1, i);
        // While dynamic bindings are in effect, the effective bindings'
        // key is part of this call's identity: a result computed under
        // one ambient context must never be reused under another. With
        // no bindings in effect the identity is the normal path.
        const dPath = dynamics ? path + "@" + dynamics.key : path;
        const m = recall(dPath, path, g, i, locals, dynamics);
        if (m) {
            if (m instanceof LR) {
                setupLeftRecursion(dPath, m);
                return m.seed;
            }
            return m;
        }
        const lr = (lrStack = new LR<R>(
            dPath,
            new MatchFail(i, 0, g),
            undefined,
            lrStack,
        ));
        memo[toMemoLoc(dPath, i)] = lr;
        const ans = callRule(path, g, i, locals, dynamics);
        lrStack = lrStack.next;
        memo[toMemoLoc(dPath, i)] = ans;
        if (lr.head) {
            lr.seed = ans;
            return leftRecurse(dPath, path, g, i, lr, locals, dynamics);
        }
        return ans;
    };

    const lineStarts = buildLineStarts(text);
    let lastLine = 0;
    /** Line and column of `offset`, both 0-based. */
    const locate = (offset: number): [line: number, col: number] => {
        // usually the offset is on the same line as the previous lookup;
        // only binary search when it has moved to a different line
        if (
            offset < lineStarts[lastLine]! ||
            (lastLine + 1 < lineStarts.length &&
                offset >= lineStarts[lastLine + 1]!)
        ) {
            let lo = 0,
                hi = lineStarts.length;
            while (lo + 1 < hi) {
                const mid = (lo + hi) >> 1;
                if (lineStarts[mid]! <= offset) lo = mid;
                else hi = mid;
            }
            lastLine = lo;
        }
        return [lastLine, offset - lineStarts[lastLine]!];
    };

    /**
     * The services the operation definitions run against (see
     * {@link OpContext}).
     */
    const ctx: OpContext<R> = {
        text,
        collector,
        createSpan(begin, end) {
            const { 0: startLine, 1: startCol } = locate(begin);
            const { 0: endLine, 1: endCol } = locate(end);
            return new Span(
                filename,
                begin,
                end,
                startLine,
                startCol,
                endLine,
                endCol,
            );
        },
        grammar,
        memo,
        applyRule,
        chargeSteps,
        errorNode,
        recover,
        recoverChild,
        cutDepth,
        consumeCut,
        committedDepth: () =>
            cutStack.reduce((n, f) => n + (f[0] > 0 ? 1 : 0), 0),
        snapshotCuts,
        restoreCuts,
        pushCutFrame: () => cutStack.push([0]),
        popCutFrame: () => cutStack.pop()?.[0] ?? 0,
        applyCut(depth) {
            const f = last(cutStack);
            if (f) f[0] = max(f[0], depth);
        },
        inCommittedScope,
    };
    try {
        const ans = applyRule(
            "",
            rule(startRule),
            startIndex,
            undefined,
            undefined,
        );
        if (ans instanceof MatchFail) {
            // The start rule didn't match at all: resync past any leading garbage.
            const children: CSTNode<R>[] = [];
            const end = recover(
                "",
                rule(startRule),
                startIndex,
                ans,
                children,
                undefined,
                undefined,
            );
            if (children.length < 1) {
                // give up entirely
                children.push(errorNode(startIndex, end, ans.expected));
            }
            return new CSTNode(ctx.createSpan(startIndex, end), null, children);
        }
        return ans;
    } catch (e) {
        const stackOverflow =
            e instanceof RangeError &&
            // apparently a regex counts as a stack frame, and can throw
            // if we use one here
            (e.message.includes("call stack") ||
                e.message.includes("Stack overflow"));
        if (!(e instanceof PathologicalError) && !stackOverflow) throw e;
        // Clean up memo to not pollute the next parse with broken
        // half-initialized memo entries
        for (const key of Object.keys(memo))
            if (key !== "__operators" && key !== "__donors")
                delete memo[key as MemoLoc];
        if (e instanceof PathologicalError) throw e;
        // if we get here it's a normal JS recursion error.
        throw new PathologicalError(
            "depth",
            maxDepth,
            ctx.createSpan(
                startIndex,
                startIndex < text.length ? startIndex + 1 : startIndex,
            ),
            "too much recursion",
        );
    }
};

/**
 * Parse truncated text -- everything up to the cursor -- for completions.
 * Returns the best-effort CST of what was typed (error nodes and all, as
 * {@link parseToCST} produces) plus every {@link Expected} recorded along the
 * way: terminals the remaining input is a prefix of, and named rules that were
 * expected where the input ran out or whose token matched right up to the end.
 * Only branches that parsed the input cleanly up to the cursor record anything
 * -- once error recovery has repaired a construct, its continuations are
 * guesses and are not reported -- so every suggestion is text the grammar can
 * actually accept next. Turning those into completion candidates (filtering by
 * prefix, asking providers for rule contexts) is the host's job.
 *
 * There is no memo option because results that failed only because the input
 * ended must never be reused once more text exists. For the same reason, token
 * rules in a completion-facing grammar should match every prefix of a valid
 * token, so a half-typed token matches up to the end and its rule is reported,
 * instead of failing outright and reporting nothing.
 */
export const parsePartial = <R extends string>(
    text: string,
    filename: Readonly<URL>,
    startRule: R,
    grammar: Grammar<R>,
    recoverNodeType: R,
    errorType: R = "BAD" as any,
    options?: ParseOptions,
): { cst: CSTNode<R>; expected: Expected[] } => {
    const collector: CompletionCollector = {
        expected: [],
        ruleStack: [],
        suppressingDepth: 0,
        recovered: 0,
    };
    const cst = parseToCST(
        text,
        filename,
        0,
        startRule,
        grammar,
        recoverNodeType,
        errorType,
        {},
        collector,
        options,
    );
    // the same attempt is often made several times (alternatives,
    // left-recursion growth passes); report each distinct one once
    const seen = new Set<string>();
    const expected = collector.expected.filter((e) => {
        const key = [
            e.kind,
            e.insert ?? "",
            e.rule ?? "",
            e.from,
            e.prefix,
            e.rulePath.join("/"),
        ].join("\0");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    return { cst, expected };
};

/**
 * Would inserting `insert` at `from` (replacing the prefix typed so far) match
 * the grammar? Checked by actually parsing the result with each suffix option;
 * the insertion counts if some completion of the text parses with the inserted
 * span consumed and no error node overlapping it.
 *
 * {@link parsePartial}'s own suggestions are already filtered to branches that
 * parsed the input cleanly, so this is mainly for validating host-supplied
 * candidates (names from a registry, say) before offering them. It costs a few
 * parses of the text, so apply it to the candidates that survive prefix
 * filtering, not to a whole registry. `placeholder` must be a token the grammar
 * accepts where a name-like thing goes.
 */
export const wouldComplete = <R extends string>(
    text: string,
    filename: Readonly<URL>,
    startRule: R,
    grammar: Grammar<R>,
    recoverNodeType: R,
    from: number,
    insert: string,
    suffixes: string[],
    errorType: R = "BAD" as any,
    options?: ParseOptions,
): boolean => {
    const hasErrorOverlapping = (node: CSTNode<R>): boolean =>
        (node.type === errorType &&
            node.span.begin < from + insert.length &&
            node.span.end > from) ||
        (node.children?.some(hasErrorOverlapping) ?? false);
    for (const suffix of suffixes) {
        let cst: CSTNode<R>;
        try {
            cst = parseToCST(
                text.slice(0, from) + insert + suffix,
                filename,
                0,
                startRule,
                grammar,
                recoverNodeType,
                errorType,
                {},
                undefined,
                options,
            );
        } catch (e) {
            // too complex to check
            if (e instanceof PathologicalError) return false;
            throw e;
        }
        if (cst.span.end >= from + insert.length && !hasErrorOverlapping(cst))
            return true;
    }
    return false;
};

/**
 * The offset of the first character of every line in `text`: entry i is where
 * line i starts. Built once when the parse context is created, so span lookups
 * never rescan the text.
 */
const buildLineStarts = (text: string): number[] => {
    const starts = [0];
    let from = 0;
    for (;;) {
        const nl = text.indexOf("\n", from);
        if (nl < 0) return starts;
        starts.push(nl + 1);
        from = nl + 1;
    }
};
