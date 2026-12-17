import { Dynamics, GrammarCombinator, Locals } from "./combinator";
import { MatchFail, type parsePartial } from "./parseToCST";
import { CSTNode } from "./cst";
import { Grammar } from "./grammar";
import { Memo } from "./parseToCST";
import { Span } from "./span";

/**
 * One thing that could come next at the end of a truncated parse, recorded by a
 * {@link CompletionCollector} during {@link parsePartial}: a terminal the
 * remaining input is a prefix of, or a named rule that was expected where the
 * input ran out (or whose token matched right up to the end, so it could still
 * grow).
 */
export interface Expected {
    kind: "keyword" | "literal" | "opsym" | "rule";
    /** For keyword/literal/opsym: the full text a completion would insert. */
    insert?: string;
    /** For rule: the innermost named rule that was expected. */
    rule?: string;
    /** The already-typed text this would complete. */
    prefix: string;
    /** Index where the prefix starts: the span a completion replaces. */
    from: number;
    /** Named rules enclosing the attempt, outermost first. */
    rulePath: readonly string[];
}

/**
 * Collects {@link Expected} entries during a truncated parse. The terminal
 * operations record into it; the rule operation maintains the rule stack.
 * Absent during ordinary parses.
 */
export interface CompletionCollector {
    expected: Expected[];
    ruleStack: string[];
    /** Greater than zero while speculatively probing during error recovery. */
    suppressingDepth: number;
    /**
     * How many error nodes recovery has inserted in the construct currently
     * being parsed. While this is nonzero, nothing records, since continuations
     * of a construct that only exists through error repair are guesses, and
     * suggesting them would offer text that will still have the error
     * recovery.
     */
    recovered: number;
}

/**
 * The services an operation's `call` needs from the parser: the input, the
 * grammar, the memoizing entry point for sub-parses, error recovery, and the
 * cut bookkeeping. Provided by `parseToCST`; see there for what each one does.
 */
export interface OpContext<R extends string> {
    readonly text: string;
    readonly memo: Memo<R>;
    readonly grammar: Grammar<R>;
    /** Present only during a truncated (completion) parse. */
    readonly collector?: CompletionCollector;
    /**
     * Create a span for the given index
     *
     * @param begin Start index (same as {@link Span.begin})
     * @param end End index (same as {@link Span.end})
     */
    createSpan(begin: number, end: number): Span;
    /**
     * Charge `n` units of work that happened outside the memoizing entry point
     * (resolving a combinator tree for a memo key, say) to the parse budget,
     * throwing the budget error at index `i` if it is exceeded. Work that is
     * not charged is work a pathological grammar gets for free.
     */
    chargeSteps(n: number, i: number): void;
    applyRule(
        path: string,
        node: GrammarCombinator<R, any>,
        i: number,
        locals: Locals<any>,
        dynamics: Dynamics,
    ): CSTNode<R> | MatchFail;
    errorNode(
        start: number,
        end: number,
        expected: GrammarCombinator<R, any>,
    ): CSTNode<R>;
    /**
     * Panic-mode recovery: scan forward for the next index where `item`
     * matches, turning all skipped source into a single error node. Returns the
     * index to continue parsing from. If nothing works, emits an error up to
     * end of input.
     *
     * Only used when NOT inside a committed scope. Inside one, the enclosing
     * construct owns resynchronization (seq_sep rescans for its failed child;
     * repeats emit a minimal error), so no bracket guessing is needed.
     */
    recover(
        path: string,
        item: GrammarCombinator<R, any>,
        i: number,
        fail: MatchFail,
        children: CSTNode<R>[],
        locals: Locals<any>,
        dynamics: Dynamics,
    ): number;
    /**
     * Local recovery for a sequence with a fail after a cut. Resynchronize to
     * the nearest position where that child matches, keeping the committed
     * prefix intact. Returns the index to continue from, or null if the child
     * never matches (give up and propagate the fail).
     *
     * The skipped text becomes a BAD node that carries the recovered child in
     * its `recovered` field. This keeps the sequence's fixed arity while still
     * allowing the parse to recover later
     */
    recoverChild(
        path: string,
        child: GrammarCombinator<R, any>,
        i: number,
        fail: MatchFail,
        children: CSTNode<R>[],
        locals: Locals<any>,
        dynamics: Dynamics,
    ): number | null;
    /** Cut depth of the innermost open rule frame (0 if there is none). */
    cutDepth(): number;
    /** Marks the innermost frame's cut as consumed by the current alternative. */
    consumeCut(): void;
    /** How many open frames currently hold a cut. */
    committedDepth(): number;
    /** A snapshot of the cut stack's depths, for speculative parses. */
    snapshotCuts(): readonly number[];
    /** Restores a snapshot taken with {@link OpContext.snapshotCuts}. */
    restoreCuts(saved: readonly number[]): void;
    /** Pushes a fresh cut frame for a rule invocation. */
    pushCutFrame(): void;
    /** Pops the innermost cut frame and returns the depth it reached. */
    popCutFrame(): number;
    /** Records a cut of the given depth in the innermost frame. */
    applyCut(depth: number): void;
    /**
     * True if an enclosing construct has committed (cut) without finishing yet.
     * Resyncs inside such a scope must stay local to it!
     */
    inCommittedScope(): boolean;
}
