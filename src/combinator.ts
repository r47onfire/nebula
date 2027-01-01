import { isArray } from "lib0/array";
import { stringify } from "lib0/json";
import { max } from "lib0/math";
import { freeze } from "lib0/object";
import { ambient, bind, nothing, param, rule, seq } from "./combinatorFactory";
import { Expected, OpContext } from "./context";
import { CSTNode } from "./cst";
import { MatchFail } from "./parseToCST";
import { internResolvedId, walkCombinator } from "./walk/combinator";

export type OpMemo = Record<string, string[]>;

/**
 * The fields of every operation's node, one entry per operation. This is a
 * separate interface (rather than being inferred from the shape of
 * {@link opDefs}) because Typescript is stupid and can't infer it from the shape
 * of {@link opDefs}.
 */
export interface OpNodeShapes<R extends string, P extends string> {
    literal: { pattern: string | readonly [string, string] };
    keyword: { tag: string; options: readonly string[] };
    opsym: { tag: string; sym: string };
    ignored: { child: GrammarCombinator<R, P> };
    donate: { child: GrammarCombinator<R, P> };
    adopt: { child: GrammarCombinator<R, P> };
    rule: { name: R; args: readonly GrammarCombinator<R, P>[] };
    param: { name: P; default: GrammarCombinator<R, P> | undefined };
    ambient: { name: string; default: GrammarCombinator<R, P> | undefined };
    bind: {
        name: string;
        value: GrammarCombinator<R, P>;
        extend: boolean;
        body: GrammarCombinator<R, P>;
    };
    sequence: {
        items: readonly GrammarCombinator<R, P>[];
        separator: GrammarCombinator<R, P> | undefined;
    };
    alternatives: {
        options: readonly GrammarCombinator<R, P>[];
        first?: boolean;
    };
    optional: { child: GrammarCombinator<R, P> };
    repeat: { items: readonly GrammarCombinator<R, P>[]; required: boolean };
    joined: {
        joiner: GrammarCombinator<R, P>;
        element: GrammarCombinator<R, P>;
        require2: boolean;
        trailing: boolean;
    };
    if: {
        condition: GrammarCombinator<R, P>;
        ifTrue: GrammarCombinator<R, P>;
        ifFalse: GrammarCombinator<R, P>;
    };
    tag: { tag: string; child: GrammarCombinator<R, P> };
    cut: { depth: number };
    lookahead: { positive: boolean; child: GrammarCombinator<R, P> };
    nonempty: { child: GrammarCombinator<R, P> };
    sameline: { child: GrammarCombinator<R, P> };
    nothing: void;
    try: { child: GrammarCombinator<R, P> };
    die: { message: string };
}

/**
 * The operation a {@link GrammarCombinator} performs; determines which of the
 * per-operation subtypes a node is, and so which named fields it has.
 */
export type GrammarOp = keyof OpNodeShapes<any, any>;

/**
 * Every subtype carries a lazily filled cache of its structural hash (see
 * {@link hashCombinator}).
 */
export interface CombinatorBase {
    readonly op: string;
}

/**
 * A single grammar node. Combinators are plain serializable data (no
 * functions), so grammars can be built, inspected, and patched as values. Each
 * operation has its own subtype with explicitly named fields; the per-operation
 * definitions (how a node is created, parsed, hashed, and rendered) live
 * together in the `opDefs` table below.
 */
export type GrammarCombinator<R extends string, P extends string> = {
    [O in GrammarOp]: CombinatorBase & { readonly op: O } & OpNodeShapes<
            R,
            P
        >[O];
}[GrammarOp] & {
    /**
     * Phantom brands (never set at runtime): the rule names this combinator
     * tree can invoke, and the parameter names it can reference. They live at
     * the top level, outside the per-operation union, because TypeScript gets
     * very confused when you try to have it infer recursively into union
     * members.
     */
    readonly ___rules_nonexistent_at_runtime?: R;
    readonly ___params_nonexistent_at_runtime?: P;
};

export type AnyCombinator = GrammarCombinator<any, any>;

/**
 * The memo path of a parameterized rule invocation names the instance by the
 * rule name plus the interned ids of its resolved arguments (see
 * {@link internResolvedId}), so different instances of the same rule memoize
 * separately. Resolving matters: `rule("e", param("op"))` inside a rule where
 * `op` is bound to `lit("+")` is the _same_ instance as `rule("e", lit("+"))`
 * (in particular, a rule recursing on its own parameters recurses on itself, so
 * left recursion still engages).
 */
const instancePath = (
    ctx: OpContext<any>,
    name: string,
    args: readonly GrammarCombinator<any, any>[],
    locals: Locals<any>,
    dynamics: Dynamics,
    path: string,
    i: number,
): string =>
    name +
    "(" +
    args
        .map((a) => {
            const { id, visited } = internResolvedId(a, locals, dynamics, path);
            ctx.chargeSteps(visited, i);
            return "#" + id;
        })
        .join(",") +
    ")";

/**
 * One argument binding of a parameterized rule invocation: the argument
 * combinator, plus the parameter scope in effect where the argument was
 * written, so that evaluating it later (via the `param` op) resolves any
 * parameters it mentions in the call site's scope, not the callee's.
 */
export interface ParamBinding {
    readonly node: GrammarCombinator<any, any>;
    readonly locals: Locals<any>;
}

/**
 * Internal implementation detail of the parser (used by parameterized
 * {@link rule} and {@link param}).
 *
 * A parameter scope: the bindings of one parameterized rule invocation, chained
 * to the enclosing scope. Scopes are immutable.
 */
export interface ParamFrame<P extends string> {
    readonly bindings: Readonly<Record<P, ParamBinding>>;
    readonly next: Locals<any>;
}
export type Locals<P extends string> = ParamFrame<P> | undefined;

/**
 * Internal implementation detail of the parser (used by dynamic {@link bind} and
 * {@link ambient}).
 *
 * The dynamic scope: a chain of dynamic bindings (bound value, scopes in which
 * it was created), innermost first. Like the {@link ParamFrame} it immutable.
 */
export interface DynBindingFrame {
    readonly name: string;
    readonly node: GrammarCombinator<any, any>;
    readonly locals: Locals<any>;
    readonly next: Dynamics;
    /**
     * The bindings actually in effect in this scope: for each name, the
     * interned id of its innermost binding's resolved value. (Shadowed bindings
     * are not included, to prevent recursive nesting bindings from eating up
     * ridiculous amounts of memory unnecessarily.)
     */
    readonly bindings: Readonly<Record<string, string>>;
    /** Computed from {@link bindings}. */
    readonly key: string;
}
export type Dynamics = DynBindingFrame | undefined;

/**
 * How one field of a combinator is mixed into its hash (see `hashFields` on
 * {@link GrammarOpDef}).
 */
export enum MixAction {
    /** A string */
    String,
    /** Same as {@link String} but semantically a tag */
    Tag,
    Number,
    Boolean,
    /**
     * A string or an array of strings (essentially the union of {@link String}
     * plus {@link StringArray})
     */
    Text,
    /** An array of strings */
    StringArray,
    /** A single sub-combinator, handled recursively */
    Child,
    /**
     * A single sub-combinator, handled recursively, which changes the scope
     * available to its children
     */
    ScopedChild,
    /** An array of sub-combinators, each handled recursively */
    Children,
    /**
     * A single sub-combinator in the auxiliary role (separator, joiner,
     * condition), that should be hashed with a different constant so it cannot
     * be confused with a sequential child
     */
    AuxChild,
}

/**
 * The definition of one grammar operation: how its nodes are created (`create`,
 * also exported as the operation's factory function), how they are parsed
 * (`call`), which of their fields feed the combinator hash (`hashFields`), and
 * how they are rendered in canonical metagrammar syntax (`describe`, see
 * {@link describeCombinator}). Keeping all four together in this table is what
 * lets the parser's dispatcher, the hash function, and the canonical renderer
 * stay generic over operations. This is the loose common shape of a definition;
 * each entry in {@link opDefs} is more precise (its `call` and `describe` are
 * typed against the exact node shape its own `create` returns).
 */
export interface GrammarOpDef<N> {
    create: (...args: any[]) => N;
    call: (
        ctx: OpContext<any>,
        node: N,
        path: string,
        i: number,
        locals: Locals<any>,
        dynamics: Dynamics,
    ) => CSTNode<any> | MatchFail;
    hashFields: readonly (readonly [field: keyof N, action: MixAction])[];
    describe: (node: N) => string;
    /**
     * The head of a node of this operation, used to select alternatives in
     * grammar patches. Wrappers return their child's head (via `recurse`, the
     * head computation itself); containers return their first element's. When
     * absent, the node is its own head.
     */
    head?: (
        node: N,
        recurse: (
            node: GrammarCombinator<any, any>,
        ) => GrammarCombinator<any, any>,
    ) => GrammarCombinator<any, any>;
    /**
     * Whether this node, acting as a head, matches a grammar-patch selector's
     * payload text (a literal's pattern, one of a keyword's options, an
     * operator symbol). When absent, the node matches no payload.
     */
    matchesPayload?: (node: N, payload: string) => boolean;
}

const singleChild = (n: GrammarCombinator<any, any>) => ({ child: n });

/**
 * Record one {@link Expected} into the completion collector, if this is a
 * truncated parse and recording is not suppressed (error-recovery probes are
 * speculative and must not record).
 */
const recordExpected = (
    ctx: OpContext<any>,
    expected: Omit<Expected, "rulePath">,
) => {
    const collector = ctx.collector;
    if (!collector || collector.suppressingDepth > 0 || collector.recovered > 0)
        return;
    collector.expected.push({
        ...expected,
        rulePath: [...collector.ruleStack],
    });
};

/**
 * Record a fixed-text terminal (a string literal, a keyword option, an operator
 * symbol) that the remaining input is a proper prefix of (and is thus a
 * completion candidate for). A failure on a genuine mismatch before the end
 * records nothing.
 */
const recordFixed = (
    ctx: OpContext<any>,
    kind: Expected["kind"],
    insert: string,
    i: number,
) => {
    const remaining = ctx.text.slice(i);
    if (remaining.length < insert.length && insert.startsWith(remaining))
        recordExpected(ctx, { kind, insert, prefix: remaining, from: i });
};

/**
 * Record the innermost named rule as a completion context: a regex token inside
 * it matched right up to the end of the input (so it could still grow; `prefix`
 * is the matched text), or was expected where the input ran out (`prefix` is
 * empty).
 */
const recordRuleContext = (ctx: OpContext<any>, prefix: string, i: number) => {
    const rule = ctx.collector?.ruleStack.at(-1);
    if (rule !== undefined)
        recordExpected(ctx, { kind: "rule", rule, prefix, from: i });
};

/** Whether a CST subtree contains an error-recovery node. Memoized per node. */
const errorCache = new WeakMap<CSTNode<any>, boolean>();
const containsError = (node: CSTNode<any>): boolean =>
    errorCache.getOrInsertComputed(
        node,
        () =>
            node.errorExpected !== undefined ||
            node.children.some(containsError),
    );

/**
 * Note that a construct has consumed a child: if the child only matched through
 * error repair, what follows in this construct is a guess and must not record
 * completions. (Checking the consumed node, rather than only counting error
 * nodes as they are created, also catches repaired nodes that were computed
 * during a recovery probe and later recalled from the memo.)
 */
const noteConsumed = (ctx: OpContext<any>, node: CSTNode<any>) => {
    const collector = ctx.collector;
    if (collector && collector.suppressingDepth === 0 && containsError(node))
        collector.recovered++;
};

/**
 * Attempt a combinator at the end of the input purely so the completion
 * collector records what could come next, discarding the result. For the places
 * that short-circuit at EOF without attempting what would come next (repeat,
 * joined), without this, the next element of a list is never attempted at the
 * cursor and completions inside lists come up empty.
 */
const attemptForCompletions = (
    ctx: OpContext<any>,
    path: string,
    node: GrammarCombinator<any, any>,
    i: number,
    locals: Locals<any>,
    dynamics: Dynamics,
) => {
    const collector = ctx.collector;
    if (!collector || collector.suppressingDepth > 0 || collector.recovered > 0)
        return;
    const savedCuts = ctx.snapshotCuts();
    ctx.applyRule(path, node, i, locals, dynamics);
    ctx.restoreCuts(savedCuts);
};

/**
 * The (weak) type of {@link opDefs}: every operation's definition, tied to its
 * declared node shape in {@link OpNodeShapes}.
 */
export type OpDefs = {
    [O in GrammarOp]: GrammarOpDef<OpNodeShapes<any, any>[O]>;
};

/**
 * A name or tag in canonical metagrammar syntax (see
 * {@link describeCombinator}): bare when it is identifier-shaped (an ASCII
 * approximation of XID), otherwise a JSON string, so any name round-trips
 * unambiguously.
 */
const describeName = (name: string): string =>
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : stringify(name);

/**
 * Names the metagrammar accepts as combinator calls with a blank before the
 * parenthesis (`kw ("x")`). A rule reference with one of these names keeps its
 * angle brackets when described: bare, in a sequence before a parenthesized
 * item, it would reparse as that call -- `(kw ("x"))` is a keyword, not a
 * sequence of rule `kw` and lit "x".
 */
export const combinatorCallNames: readonly string[] = [
    "kw",
    "op",
    "lit",
    "rule",
    "regex",
    "ignored",
    "donate",
    "adopt",
    "opt",
    "rep",
    "seq",
    "ssep",
    "alt",
    "altFirst",
    "joined",
    "if_",
    "tag",
    "cut",
    "lookahead",
    "nonempty",
    "sameline",
    "nothing",
    "try_",
    "die",
    "param",
    "ambient",
    "bind",
    "yes",
    "no",
];

/**
 * A rule reference in canonical metagrammar syntax: the bare name when that is
 * unambiguous (identifier-shaped, no arguments, not a combinator call name),
 * otherwise `<name>`, `<"quoted name">`, or `<name(args)>`. Bare is safe in
 * every position describe output puts a child: sequence and branch items are
 * space/comma/bar separated, and every other child position is parenthesized,
 * so a bare name never sits adjacent to a following `(`.
 */
const describeRule = (
    name: string,
    args: readonly GrammarCombinator<any, any>[],
): string =>
    args.length === 0 &&
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
    !combinatorCallNames.includes(name)
        ? name
        : "<" +
          describeName(name) +
          (args.length
              ? "(" + args.map((arg) => describeBranch(arg)).join(", ") + ")"
              : "") +
          ">";

/** A param/ambient reference: `$name` / `@name`, with optional `:(D)` default. */
const describeNamedDefault = (
    sigil: string,
    name: string,
    defaultValue: GrammarCombinator<any, any> | undefined,
): string =>
    sigil +
    describeName(name) +
    (defaultValue !== undefined ? ":" + parenthesize(defaultValue) : "");

/** A child combinator parenthesized: `(D)`. */
const parenthesize = (child: GrammarCombinator<any, any>): string =>
    "(" + describeCombinator(child) + ")";

/**
 * A sequence in canonical metagrammar syntax: space-separated `(D D D)`. The
 * empty and single-item forms keep a comma -- `(,)` and `(D,)` -- since `()` is
 * nothing and `(D)` is just a parenthesized child.
 */
const describeSequence = (
    items: readonly GrammarCombinator<any, any>[],
): string =>
    items.length === 0
        ? "(,)"
        : items.length === 1
          ? "(" + describeCombinator(items[0]!) + ",)"
          : "(" + items.map((item) => describeCombinator(item)).join(" ") + ")";

/**
 * One branch of an alternative, one item of a repeat, or one rule argument: a
 * plain sequence is written bare, space-separated (`a b c`), since the
 * surrounding `|`, `,`, or `)` already delimits it. That is what makes the
 * repeat-of-sequences form `(a b c, d, e)+`.
 */
const describeBranch = (child: GrammarCombinator<any, any>): string =>
    child.op === "sequence" &&
    child.separator === undefined &&
    child.items.length >= 2
        ? child.items.map((item) => describeCombinator(item)).join(" ")
        : describeCombinator(child);

/**
 * A regex literal in canonical metagrammar syntax: `/src/flags` when that
 * spelling is unambiguous (nonempty source with no unescaped `/` or line break,
 * and only ordinary flag letters; `//` is the metagrammar's `if` separator),
 * otherwise `regex("src", "flags")`.
 */
const describeRegex = (source: string, flags: string): string =>
    source.length > 0 &&
    /^([^\/\\\n\r]|\\.)*$/.test(source) &&
    /^[dgimsuvy]*$/.test(flags) // cSpell: ignore dgimsuvy
        ? "/" + source + "/" + flags
        : "regex(" + stringify(source) + ", " + stringify(flags) + ")";

/** The definition of every grammar operation, keyed by its `op`. */
export const opDefs = {
    // ---------------------------------------------------------------------------
    // tok

    literal: {
        create: (pattern: string | [string, string]) => ({
            pattern: freeze(pattern),
        }),
        call(ctx, node, _, i) {
            const pattern = node.pattern;
            if ((isArray as (x: unknown) => x is readonly any[])(pattern)) {
                const re = new RegExp(pattern[0], pattern[1] + "y");
                re.lastIndex = i;
                const match = re.exec(ctx.text);
                if (match) {
                    // a token that matched right up to the end of the input
                    // could still grow: its rule is a completion context
                    if (
                        match[0].length > 0 &&
                        i + match[0].length === ctx.text.length
                    )
                        recordRuleContext(ctx, match[0], i);
                    return new CSTNode(
                        ctx.createSpan(i, i + match[0].length),
                        null,
                        [],
                        false,
                        null,
                        match[0],
                    );
                }
                if (i === ctx.text.length) recordRuleContext(ctx, "", i);
                return new MatchFail(i, 0, node as GrammarCombinator<any, any>);
            }
            if (ctx.text.startsWith(pattern, i))
                return new CSTNode(
                    ctx.createSpan(i, i + pattern.length),
                    null,
                    [],
                    false,
                    null,
                    pattern,
                );
            recordFixed(ctx, "literal", pattern, i);
            return new MatchFail(i, 0, node as GrammarCombinator<any, any>);
        },
        hashFields: [["pattern", MixAction.Text]],
        matchesPayload: (node, payload) =>
            node.pattern === payload ||
            (isArray(node.pattern) && node.pattern[0] === payload),
        describe: ({ pattern }) =>
            isArray(pattern)
                ? describeRegex(pattern[0], pattern[1])
                : stringify(pattern),
    },

    // ---------------------------------------------------------------------------
    // kw

    keyword: {
        create: (t: string, ...options: string[]) => ({
            tag: t,
            options: freeze(options),
        }),
        call(ctx, node, _, i) {
            const { options, tag } = node;
            const re = new RegExp(
                "\\b(" + options.map(RegExp.escape).join("|") + ")\\b",
                "y",
            );
            re.lastIndex = i;
            const match = re.exec(ctx.text);
            if (match)
                return new CSTNode(
                    ctx.createSpan(i, i + match[0].length),
                    null,
                    [],
                    true,
                    tag,
                    match[0],
                );
            // a keyword can only complete here if it could start here
            if (!(i > 0 && /\w/.test(ctx.text[i - 1]!)))
                for (const option of options)
                    recordFixed(ctx, "keyword", option, i);
            return new MatchFail(i, 0, node as GrammarCombinator<any, any>);
        },
        hashFields: [
            ["tag", MixAction.Tag],
            ["options", MixAction.StringArray],
        ],
        matchesPayload: (node, payload) => node.options.includes(payload),
        describe: ({ tag, options }) =>
            "%" +
            describeName(tag) +
            "=" +
            options.map((option) => stringify(option)).join("/"),
    },

    // ---------------------------------------------------------------------------
    // op
    opsym: {
        create: (t: string, op: string) => ({ tag: t, sym: op }),
        call(ctx, node, _, i) {
            const memo = (ctx.memo.__operators ??= ((): OpMemo => {
                const allOps = Object.values(ctx.grammar)
                    .map((x): GrammarCombinator<any, any> => x.def)
                    .reduce(
                        (prev, x) => [
                            ...prev,
                            ...walkCombinator(x, undefined, {
                                leaf: (node) =>
                                    node.op === "opsym" ? [node.sym] : [],
                                fold: (fields) => fields.flatMap((x) => x[2]),
                            }),
                        ],
                        [] as string[],
                    );
                const memo = Object.fromEntries(
                    allOps.map((x) => [
                        x,
                        allOps
                            .filter((op) => op !== x && op.startsWith(x))
                            .map((op) => op.slice(x.length)),
                    ]),
                );
                // console.log(memo);
                return memo;
            })());
            const { sym, tag } = node;
            if (
                ctx.text.startsWith(sym, i) &&
                memo[sym]!.every((s) => !ctx.text.startsWith(s, i + sym.length))
            )
                return new CSTNode(
                    ctx.createSpan(i, i + sym.length),
                    null,
                    [],
                    true,
                    tag,
                    sym,
                );
            recordFixed(ctx, "opsym", sym, i);
            return new MatchFail(i, 0, node as GrammarCombinator<any, any>);
        },
        hashFields: [
            ["sym", MixAction.String],
            ["tag", MixAction.Tag],
        ],
        matchesPayload: (node, payload) => node.sym === payload,
        describe: ({ tag, sym }) =>
            "~" + describeName(tag) + "=" + stringify(sym),
    },

    // ---------------------------------------------------------------------------
    // ign

    ignored: {
        create: singleChild,
        call(ctx, { child }, path, i, locals, dynamics) {
            const cst = ctx.applyRule(path + "/", child, i, locals, dynamics);
            return cst instanceof MatchFail
                ? cst
                : new CSTNode(cst.span, null, [cst], true);
        },
        hashFields: [["child", MixAction.Child]],
        head: (node, recurse) => recurse(node.child),
        describe: ({ child }) => ";" + parenthesize(child),
    },

    // ---------------------------------------------------------------------------
    // donate / adopt

    donate: {
        create: singleChild,
        call(ctx, { child }, path, i, locals, dynamics) {
            const cst = ctx.applyRule(path + "/", child, i, locals, dynamics);
            if (cst instanceof MatchFail) return cst;
            // Mark the produced node as a name donor for the nearest
            // enclosing adopt. The registry lives on the parse memo, next
            // to the operator-guard memo, and dies with the parse.
            (ctx.memo.__donors ??= new WeakSet()).add(cst);
            return cst;
        },
        hashFields: [["child", MixAction.Child]],
        head: (node, recurse) => recurse(node.child),
        describe: ({ child }) => ">" + parenthesize(child),
    },

    adopt: {
        create: singleChild,
        call(ctx, { child }, path, i, locals, dynamics) {
            const cst = ctx.applyRule(path + "/", child, i, locals, dynamics);
            if (cst instanceof MatchFail) return cst;
            // Only an unnamed container can take a new name; named nodes,
            // leaves, and error nodes pass through untouched.
            if (
                cst.type !== null ||
                cst.text !== null ||
                cst.errorExpected !== undefined
            )
                return cst;
            const donors = ctx.memo.__donors;
            const donorIndex = donors
                ? cst.children.findIndex(
                      (n) => n.type !== null && donors.has(n),
                  )
                : -1;
            if (donorIndex < 0) return cst;
            const donor = cst.children[donorIndex]!;
            // The container takes the donor's name, and the donor dissolves
            // into it: unnamed containers inside the donor flatten away,
            // the donor's own text leaves are flagged ignored (the
            // operator's spelling is not part of the AST), and any named
            // children it captured  are promoted into the container in its
            // lace. Every leaf stays in the tree exactly once, in order,
            // so the source is still reproduced exactly.
            const dissolve = (
                children: readonly CSTNode<any>[],
            ): CSTNode<any>[] =>
                children.flatMap((n) => {
                    if (n.text !== null)
                        return [
                            n.ignored
                                ? n
                                : new CSTNode(
                                      n.span,
                                      n.type,
                                      n.children,
                                      true,
                                      n.tag,
                                      n.text,
                                      n.errorExpected,
                                  ),
                        ];
                    if (
                        n.type === null &&
                        !n.ignored &&
                        n.errorExpected === undefined
                    )
                        return dissolve(n.children);
                    return [n];
                });
            return new CSTNode(
                cst.span,
                donor.type,
                [
                    ...cst.children.slice(0, donorIndex),
                    ...dissolve(donor.children),
                    ...cst.children.slice(donorIndex + 1),
                ],
                cst.ignored,
                cst.tag,
                cst.text,
                cst.errorExpected,
            );
        },
        hashFields: [["child", MixAction.Child]],
        head: (node, recurse) => recurse(node.child),
        describe: ({ child }) => "<" + parenthesize(child),
    },

    // ---------------------------------------------------------------------------
    // rule

    rule: {
        create: (r: string, ...args: GrammarCombinator<any, any>[]) => ({
            name: r,
            args: freeze(args),
        }),
        call(ctx, { name, args = [] }, path, i, locals, dynamics) {
            const entry = ctx.grammar[name];
            if (!entry)
                throw new Error("unknown named rule " + name + " at " + path);
            let bodyPath = name,
                bodyLocals = locals;
            const { def, params } = entry;
            if (params && params.length > 0) {
                // Parameterized rule: bind the supplied arguments, each
                // capturing the scope in effect at this call site, and
                // evaluate the body under a memo path that names the
                // instance (the rule name plus the hashes of its argument
                // combinators), so that different instances of the same rule
                // memoize separately. Arguments may be omitted from the
                // end; an omitted parameter remains unbound, so a reference
                // through `param(name, default)` uses its default, while a
                // reference with no default reports the parameter as unbound.
                if (args.length > params.length)
                    throw new Error(
                        `too many arguments to rule ${name} (expected ${params.length} but got ${args.length}) at ${path}`,
                    );
                const bindings: Record<string, ParamBinding> = {};
                for (let k = 0; k < args.length; k++)
                    bindings[params[k]!] = { node: args[k]!, locals };
                bodyPath = instancePath(
                    ctx,
                    name,
                    args,
                    locals,
                    dynamics,
                    path,
                    i,
                );
                bodyLocals = { bindings, next: locals };
            } else {
                if (args.length)
                    throw new Error(
                        "rule " + name + " takes no arguments at " + path,
                    );
            }
            ctx.pushCutFrame();
            ctx.collector?.ruleStack.push(name);
            const cst = ctx.applyRule(bodyPath, def, i, bodyLocals, dynamics);
            ctx.collector?.ruleStack.pop();
            const frameDepth = ctx.popCutFrame();
            if (cst instanceof MatchFail) {
                const d = max(cst.cut, frameDepth);
                return d === cst.cut
                    ? cst
                    : new MatchFail(cst.i, d, cst.expected);
            }
            // Don't nest when the rule only delegated to another named rule
            if (cst.text === null && cst.type !== null) return cst;
            return new CSTNode(cst.span, name, [cst], false);
        },
        hashFields: [
            ["name", MixAction.String],
            ["args", MixAction.Children],
        ],
        describe: ({ name, args }) => describeRule(name, args),
    },

    // ---------------------------------------------------------------------------
    // param

    param: {
        create: (p: string, defaultValue?: GrammarCombinator<any, any>) => ({
            name: p,
            default: defaultValue,
        }),
        call(ctx, { name, default: defaultValue }, path, i, locals, dynamics) {
            for (let scope = locals; scope; scope = scope.next) {
                const binding = scope.bindings[name];
                // Evaluate the argument under its own memo path: the memo is
                // keyed by path alone, so reusing this reference's path would
                // collide with the param op's own in-progress entry. The
                // argument's own parameters resolve in the scope it captured,
                // but any dynamic parameters it mentions resolve in the
                // ambient context in effect here, at its use.
                if (binding)
                    return ctx.applyRule(
                        path + "$" + name,
                        binding.node,
                        i,
                        binding.locals,
                        dynamics,
                    );
            }
            if (defaultValue)
                return ctx.applyRule(
                    path + "$" + name,
                    defaultValue,
                    i,
                    locals,
                    dynamics,
                );
            throw new Error("unbound rule parameter " + name + " at " + path);
        },
        hashFields: [
            ["name", MixAction.String],
            ["default", MixAction.Child],
        ],
        describe: ({ name, default: defaultValue }) =>
            describeNamedDefault("$", name, defaultValue),
    },

    // ---------------------------------------------------------------------------
    // ambient

    ambient: {
        create: (p: string, defaultValue?: GrammarCombinator<any, any>) => ({
            name: p,
            default: defaultValue,
        }),
        call(ctx, { name, default: defaultValue }, path, i, locals, dynamics) {
            for (let dyn = dynamics; dyn; dyn = dyn.next) {
                // As with param, the value gets its own memo path -- and the
                // path names the binding's frame key, because the same
                // reference under different bindings must not share a memo
                // entry even though the value is evaluated in the scope
                // outside the bind. It is evaluated with the lexical scope of
                // the bind that supplied it, and the dynamic scope outside
                // that bind.
                if (dyn.name === name)
                    return ctx.applyRule(
                        path + "$@" + name + "#" + dyn.key,
                        dyn.node,
                        i,
                        dyn.locals,
                        dyn.next,
                    );
            }
            if (defaultValue)
                return ctx.applyRule(
                    path + "$@" + name,
                    defaultValue,
                    i,
                    locals,
                    dynamics,
                );
            throw new Error(
                "unbound dynamic parameter " + name + " at " + path,
            );
        },
        hashFields: [
            ["name", MixAction.String],
            ["default", MixAction.Child],
        ],
        describe: ({ name, default: defaultValue }) =>
            describeNamedDefault("@", name, defaultValue),
    },

    // ---------------------------------------------------------------------------
    // bind

    bind: {
        create: (
            p: string,
            extend: boolean,
            value: GrammarCombinator<any, any>,
            body: GrammarCombinator<any, any>,
        ) => ({ name: p, value, extend, body }),
        call(ctx, { name, value, extend, body }, path, i, locals, dynamics) {
            const node = extend ? seq(ambient(name, nothing()), value) : value;
            // The new binding replaces any outer binding of the same name
            // in the effective set. Its identity in the key is the interned
            // id of the resolved value tree, so the size stays fixed even if the
            // actual data stored gets larger and larger (O(n) growth versus O(n^2)
            // when the data is JSON'ed to be the key).
            const resolved = internResolvedId(node, locals, dynamics, path);
            ctx.chargeSteps(resolved.visited, i);
            const bindings: Record<string, string> = {
                ...dynamics?.bindings,
                [name]: "#" + resolved.id,
            };
            // a binding may be named "__proto__". Why? I have no idea.
            const sorted: Record<string, string> = Object.create(null);
            // Sort keys so it's not order-dependent.
            for (const k of Object.keys(bindings).sort())
                sorted[k] = bindings[k]!;
            const frame: DynBindingFrame = {
                name,
                node,
                locals,
                next: dynamics,
                bindings: sorted,
                key: stringify(sorted),
            };
            return ctx.applyRule(path + "/b", body, i, locals, frame);
        },
        hashFields: [
            ["name", MixAction.String],
            ["value", MixAction.Child],
            ["extend", MixAction.Boolean],
            ["body", MixAction.ScopedChild],
        ],
        head: (node, recurse) => recurse(node.body),
        describe: ({ name, value, extend, body }) =>
            (extend ? "&+" : "&") +
            describeName(name) +
            "=" +
            parenthesize(value) +
            "->" +
            parenthesize(body),
    },

    // ---------------------------------------------------------------------------
    // seq / ssep

    sequence: {
        create: (
            s: GrammarCombinator<any, any> | undefined,
            ...n: GrammarCombinator<any, any>[]
        ) => ({
            items: freeze(n),
            separator: s,
        }),
        call(ctx, node, path, i, locals, dynamics) {
            const children: CSTNode<any>[] = [];
            const start = i;
            const { items, separator } = node,
                len = items.length;
            const currentCut = ctx.cutDepth();
            for (let j = 0; j < len; j++) {
                // try sep between items only
                if (j > 0 && separator) {
                    const sepThing = ctx.applyRule(
                        path + "/s",
                        separator,
                        i,
                        locals,
                        dynamics,
                    );
                    if (sepThing instanceof MatchFail) {
                        children.push(
                            new CSTNode(ctx.createSpan(i, i), null, [], true),
                        );
                    } else {
                        children.push(sepThing);
                        i = sepThing.span.end;
                        noteConsumed(ctx, sepThing);
                    }
                }
                const child = items[j]!;
                const thisMatch = ctx.applyRule(
                    path + "/" + j,
                    child,
                    i,
                    locals,
                    dynamics,
                );
                if (thisMatch instanceof MatchFail) {
                    if (thisMatch.cut === Infinity) return thisMatch;
                    if (ctx.cutDepth() > currentCut) {
                        // we did another cut inside
                        // resync to the failed child (without breaking the outer grammar node)
                        if (ctx.committedDepth() > 1) return thisMatch;
                        const resumed = ctx.recoverChild(
                            path + "/" + j,
                            child,
                            i,
                            thisMatch,
                            children,
                            locals,
                            dynamics,
                        );
                        if (resumed === null) return thisMatch;
                        i = resumed;
                        continue;
                    }
                    return thisMatch;
                }
                children.push(thisMatch);
                i = thisMatch.span.end;
                noteConsumed(ctx, thisMatch);
            }
            return new CSTNode(ctx.createSpan(start, i), null, children);
        },
        hashFields: [
            ["items", MixAction.Children],
            ["separator", MixAction.AuxChild],
        ],
        head: (node, recurse) => {
            for (const item of node.items) {
                const head = recurse(item);
                if (head.op !== "nothing") return head;
            }
            return node as GrammarCombinator<any, any>;
        },
        describe: ({ items, separator }) =>
            (separator !== undefined ? parenthesize(separator) + "@" : "") +
            describeSequence(items),
    },

    // ---------------------------------------------------------------------------
    // alt

    alternatives: {
        create: (first: boolean, ...n: GrammarCombinator<any, any>[]) => ({
            options: freeze(n),
            first,
        }),
        call(ctx, node, path, i, locals, dynamics) {
            const { options: items, first } = node,
                len = items.length;
            const options: CSTNode<any>[] = [];
            let furthestFail: MatchFail | undefined;
            // completion recording: each branch starts from the recovery
            // state at entry, and the winning branch's state propagates, so
            // a branch that only matched through error repair silences
            // recordings in what follows it, without silencing its siblings
            const collector = ctx.collector;
            const recoveredAtEntry = collector?.recovered ?? 0;
            let winner: CSTNode<any> | undefined;
            let winnerRecovered = recoveredAtEntry;
            for (let j = 0; j < len; j++) {
                const depthBefore = ctx.cutDepth();
                if (collector) collector.recovered = recoveredAtEntry;
                const thisMatch = ctx.applyRule(
                    path + "/" + j,
                    items[j]!,
                    i,
                    locals,
                    dynamics,
                );
                if (thisMatch instanceof MatchFail) {
                    const childCut = thisMatch.cut;
                    const d = max(
                        childCut,
                        ctx.cutDepth() > depthBefore ? ctx.cutDepth() : 0,
                    );
                    if (d === 0) {
                        // track the furthest failure for better error messages
                        if (!furthestFail || thisMatch.i > furthestFail.i)
                            furthestFail = thisMatch;
                        continue;
                    }
                    ctx.consumeCut();
                    // propagate the child's cut depth unchanged; only decrement if the cut was from this level
                    const newCut = childCut > 0 ? childCut : d - 1;
                    return new MatchFail(
                        thisMatch.i,
                        newCut,
                        thisMatch.expected,
                    );
                }
                noteConsumed(ctx, thisMatch);
                // A cut inside a successful alternative commits the choice:
                // return it now instead of letting a later, longer alternative win.
                // Alternatively, if we're intended to return the first one, do that.
                if (ctx.cutDepth() > depthBefore || first) return thisMatch;
                options.push(thisMatch);
                if (!winner || thisMatch.span.end > winner.span.end) {
                    winner = thisMatch;
                    winnerRecovered = collector?.recovered ?? 0;
                }
            }
            if (collector)
                collector.recovered = winner
                    ? winnerRecovered
                    : recoveredAtEntry;
            return (
                winner ??
                furthestFail ??
                new MatchFail(i, 0, node as GrammarCombinator<any, any>)
            );
        },
        hashFields: [
            ["options", MixAction.Children],
            ["first", MixAction.Boolean],
        ],
        describe: ({ options, first }) => {
            const bar = first ? "||" : "|";
            return options.length === 0
                ? "(" + bar + ")"
                : "(" +
                      options
                          .map((c) => describeBranch(c))
                          .join(" " + bar + " ") +
                      (options.length === 1 ? " " + bar : "") +
                      ")";
        },
    },

    // ---------------------------------------------------------------------------
    // opt

    optional: {
        create: singleChild,
        call(ctx, { child }, path, i, locals, dynamics) {
            const cst = ctx.applyRule(path + "/", child, i, locals, dynamics);
            // don't swallow a cut fail
            return cst instanceof MatchFail
                ? cst.cut > 0
                    ? cst
                    : new CSTNode(ctx.createSpan(i, i), null)
                : cst;
        },
        hashFields: [["child", MixAction.Child]],
        describe: ({ child }) => parenthesize(child) + "?",
    },

    // ---------------------------------------------------------------------------
    // rep

    repeat: {
        // TODO: expose repeat_seq, it's implemented but not exposed by create + factories
        create: (r: boolean, n: GrammarCombinator<any, any>) => ({
            items: freeze([n]),
            required: r,
        }),
        call(ctx, { items: nodes, required }, path, i, locals, dynamics) {
            const start = i;
            const children: CSTNode<any>[] = [];
            const len = nodes.length;
            // an error in one item does not silence completions in the next
            const recoveredAtEntry = ctx.collector?.recovered ?? 0;
            if (len > 0) {
                for (let count = 0; ; count++) {
                    if (ctx.collector)
                        ctx.collector.recovered = recoveredAtEntry;
                    if (i >= ctx.text.length) {
                        // oh no
                        attemptForCompletions(
                            ctx,
                            path + "/*",
                            nodes[count % len]!,
                            i,
                            locals,
                            dynamics,
                        );
                        if (required && count < 1)
                            return new MatchFail(i, 0, nodes[0]!);
                        break;
                    }
                    const item = nodes[count % len]!;
                    const thisMatch = ctx.applyRule(
                        path + "/*",
                        item,
                        i,
                        locals,
                        dynamics,
                    );
                    if (thisMatch instanceof MatchFail) {
                        if (
                            thisMatch.cut === Infinity ||
                            // treat x+ is x x*
                            (required && count < 1)
                        )
                            return thisMatch;
                        if (thisMatch.cut > 0) {
                            if (ctx.inCommittedScope()) {
                                // don't leak cuts, to allow resync
                                const end = max(thisMatch.i, i + 1);
                                children.push(
                                    ctx.errorNode(i, end, thisMatch.expected),
                                );
                                i = end;
                                continue;
                            }
                            // Not committed: panic-mode resync to next match.
                            const next = ctx.recover(
                                path + "/*",
                                item,
                                i,
                                thisMatch,
                                children,
                                locals,
                                dynamics,
                            );
                            if (next <= i) break; // nowhere left to go
                            i = next;
                            continue;
                        }
                        // normal failure
                        break;
                    }
                    if (thisMatch.span.end === i) break; // no progress = stop
                    children.push(thisMatch);
                    i = thisMatch.span.end;
                }
            }
            return new CSTNode(ctx.createSpan(start, i), null, children);
        },
        hashFields: [
            ["items", MixAction.Children],
            ["required", MixAction.Boolean],
        ],
        head: (node, recurse) =>
            node.items.length > 0
                ? recurse(node.items[0]!)
                : (node as GrammarCombinator<any, any>),
        describe: ({ items, required }) =>
            (items.length === 1
                ? parenthesize(items[0]!)
                : "(" +
                  items.map((item) => describeBranch(item)).join(", ") +
                  (items.length === 0 ? "," : "") +
                  ")") + (required ? "+" : "*"),
    },

    // ---------------------------------------------------------------------------
    // joined

    joined: {
        create: (
            j: GrammarCombinator<any, any>,
            n: GrammarCombinator<any, any>,
            r2: boolean,
            t: boolean,
        ) => ({ joiner: j, element: n, require2: r2, trailing: t }),
        call(
            ctx,
            { element: elemRule, joiner: sepRule, require2, trailing },
            path,
            i,
            locals,
            dynamics,
        ) {
            const start = i;
            const children: CSTNode<any>[] = [];
            const minimum = require2 ? 3 : 1; // children interleave elements and separators: two elements are 3 children
            let lastWasSep = false;
            // an error in one element does not silence completions in the
            // next, but it does silence continuations of that same element:
            // restore the recovery state only when a new element begins
            const recoveredAtEntry = ctx.collector?.recovered ?? 0;
            for (;;) {
                if (i >= ctx.text.length) {
                    // whatever would come next -- an element after a
                    // separator, a separator after an element -- is a
                    // completion context
                    if (children.length === 0 || lastWasSep) {
                        if (ctx.collector)
                            ctx.collector.recovered = recoveredAtEntry;
                        attemptForCompletions(
                            ctx,
                            path + "/e",
                            elemRule,
                            i,
                            locals,
                            dynamics,
                        );
                    } else
                        attemptForCompletions(
                            ctx,
                            path + "/s",
                            sepRule,
                            i,
                            locals,
                            dynamics,
                        );
                    // at EOF don't allow a trailing separator unless trailing sep is allowed in general
                    if (children.length < minimum || (!trailing && lastWasSep))
                        return new MatchFail(i, 0, elemRule);
                    break;
                }
                if (ctx.collector) ctx.collector.recovered = recoveredAtEntry;
                const elem = ctx.applyRule(
                    path + "/e",
                    elemRule,
                    i,
                    locals,
                    dynamics,
                );
                if (elem instanceof MatchFail) {
                    if (elem.cut === Infinity) return elem;
                    if (elem.cut > 0) {
                        if (ctx.inCommittedScope()) {
                            // Inside a committed construct: keep it local.
                            const end = max(elem.i, i + 1);
                            children.push(ctx.errorNode(i, end, elem.expected));
                            i = end;
                            continue;
                        }
                        const next = ctx.recover(
                            path + "/e",
                            elemRule,
                            i,
                            elem,
                            children,
                            locals,
                            dynamics,
                        );
                        if (next <= i) break;
                        i = next;
                        continue;
                    }
                    if (children.length < minimum) return elem; // need at least one or two elements
                    // trailing sep is cut-fail
                    if (trailing) break;
                    return new MatchFail(elem.i, 1, elem.expected);
                }
                children.push(elem);
                i = elem.span.end;
                lastWasSep = false;
                noteConsumed(ctx, elem);
                const s = ctx.applyRule(
                    path + "/s",
                    sepRule,
                    i,
                    locals,
                    dynamics,
                );
                if (s instanceof MatchFail) {
                    if (s.cut === Infinity) return s;
                    if (s.cut > 0) {
                        if (ctx.inCommittedScope()) {
                            const end = max(s.i, i + 1);
                            children.push(ctx.errorNode(i, end, s.expected));
                            i = end;
                            continue;
                        }
                        const next = ctx.recover(
                            path + "/s",
                            sepRule,
                            i,
                            s,
                            children,
                            locals,
                            dynamics,
                        );
                        if (next <= i) break;
                        i = next;
                        continue;
                    }
                    if (children.length < minimum) return s; // need at least one or two elements
                    break; // no separator: done
                }
                if (s.span.end === i) break; // empty separator ?!?
                children.push(s);
                i = s.span.end;
                lastWasSep = true;
            }
            return new CSTNode(ctx.createSpan(start, i), null, children);
        },
        hashFields: [
            ["element", MixAction.Child],
            ["joiner", MixAction.AuxChild],
            ["require2", MixAction.Boolean],
            ["trailing", MixAction.Boolean],
        ],
        head: (node, recurse) => recurse(node.element),
        describe: ({ element, joiner, require2, trailing }) =>
            parenthesize(joiner) +
            "." +
            parenthesize(element) +
            "+" +
            (require2 ? "2" : "") +
            (trailing ? "t" : ""),
    },

    // ---------------------------------------------------------------------------
    // if

    if: {
        create: (
            c: GrammarCombinator<any, any>,
            t: GrammarCombinator<any, any>,
            f: GrammarCombinator<any, any>,
        ) => ({ condition: c, ifTrue: t, ifFalse: f }),
        call: (
            ctx,
            { condition, ifTrue, ifFalse },
            path,
            i,
            locals,
            dynamics,
        ) =>
            ctx.applyRule(
                path + "/c",
                condition,
                i,
                locals,
                dynamics,
            ) instanceof MatchFail
                ? ctx.applyRule(path + "/f", ifFalse, i, locals, dynamics)
                : ctx.applyRule(path + "/t", ifTrue, i, locals, dynamics),
        hashFields: [
            ["condition", MixAction.AuxChild],
            ["ifTrue", MixAction.Child],
            ["ifFalse", MixAction.Child],
        ],
        describe: ({ condition, ifTrue, ifFalse }) =>
            "(?" +
            parenthesize(condition) +
            " " +
            parenthesize(ifTrue) +
            " // " +
            parenthesize(ifFalse) +
            ")",
    },

    // ---------------------------------------------------------------------------
    // tag

    tag: {
        create: (t: string, n: GrammarCombinator<any, any>) => ({
            tag: t,
            child: n,
        }),
        call(ctx, node, path, i, locals, dynamics) {
            const { tag: tagName, child } = node;
            const cst = ctx.applyRule(path + "/", child, i, locals, dynamics);
            return cst instanceof MatchFail
                ? cst
                : new CSTNode(cst.span, null, [cst], false, tagName);
        },
        hashFields: [
            ["tag", MixAction.Tag],
            ["child", MixAction.Child],
        ],
        head: (node, recurse) => recurse(node.child),
        describe: ({ tag, child }) =>
            "#" + describeName(tag) + "=" + parenthesize(child),
    },

    // ---------------------------------------------------------------------------
    // cut

    cut: {
        create: (d = 1) => ({ depth: d }),
        call(ctx, { depth }, _, i) {
            ctx.applyCut(depth);
            return new CSTNode(ctx.createSpan(i, i), null, [], true);
        },
        hashFields: [["depth", MixAction.Number]],
        describe: ({ depth }) => "!" + String(depth),
    },

    // ---------------------------------------------------------------------------
    // lookahead

    lookahead: {
        create: (p: boolean, n: GrammarCombinator<any, any>) => ({
            positive: p,
            child: n,
        }),
        call(ctx, node, path, i, locals, dynamics) {
            const { positive, child } = node;
            const cst = ctx.applyRule(path + "/?", child, i, locals, dynamics);
            return cst instanceof MatchFail !== positive
                ? new CSTNode(ctx.createSpan(i, i), null, [], true)
                : new MatchFail(i, 0, node as GrammarCombinator<any, any>);
        },
        hashFields: [
            ["positive", MixAction.Boolean],
            ["child", MixAction.Child],
        ],
        describe: ({ positive, child }) =>
            "(?" + (positive ? "=" : "!") + parenthesize(child) + ")",
    },

    // ---------------------------------------------------------------------------
    // nonempty / sameline

    nonempty: {
        create: singleChild,
        call(ctx, node, path, i, locals, dynamics) {
            const { child } = node;
            const cst = ctx.applyRule(path + "/", child, i, locals, dynamics);
            return cst instanceof MatchFail
                ? cst
                : cst.span.end === i
                  ? new MatchFail(i, 0, node as GrammarCombinator<any, any>)
                  : cst;
        },
        hashFields: [["child", MixAction.Child]],
        head: (node, recurse) => recurse(node.child),
        describe: ({ child }) => "(+" + describeCombinator(child) + ")",
    },

    sameline: {
        create: singleChild,
        call(ctx, node, path, i, locals, dynamics) {
            const { child } = node;
            const cst = ctx.applyRule(path + "/", child, i, locals, dynamics);
            return cst instanceof MatchFail
                ? cst
                : cst.span.startLine !== cst.span.endLine
                  ? new MatchFail(i, 0, node as GrammarCombinator<any, any>)
                  : cst;
        },
        hashFields: [["child", MixAction.Child]],
        head: (node, recurse) => recurse(node.child),
        describe: ({ child }) => "(=" + describeCombinator(child) + ")",
    },

    // ---------------------------------------------------------------------------
    // eps

    nothing: {
        create: () => {},
        call: (ctx, __, ___, i) => new CSTNode(ctx.createSpan(i, i), null),
        hashFields: [],
        describe: () => "()",
    },

    // ---------------------------------------------------------------------------
    // try

    try: {
        create: singleChild,
        call(ctx, { child }, path, i, locals, dynamics) {
            // Speculative parse: if node fails, hide the cuts
            const savedCuts = ctx.snapshotCuts();
            const cst = ctx.applyRule(path + "/", child, i, locals, dynamics);
            if (cst instanceof MatchFail) {
                ctx.restoreCuts(savedCuts);
                return new MatchFail(cst.i, 0, cst.expected);
            }
            return cst;
        },
        hashFields: [["child", MixAction.Child]],
        head: (node, recurse) => recurse(node.child),
        describe: ({ child }) => "[" + parenthesize(child) + "]",
    },

    // ---------------------------------------------------------------------------
    // die

    die: {
        create: (m: string) => ({ message: m }),
        call: (_, node, __, i) =>
            new MatchFail(i, Infinity, node as GrammarCombinator<any, any>),
        hashFields: [["message", MixAction.String]],
        describe: ({ message }) => "^" + stringify(message),
    },

    // ---------------------------------------------------------------------------
} satisfies OpDefs;

/**
 * Renders a combinator in canonical Backolon metagrammar syntax, via its
 * operation's `describe` in {@link opDefs}. The output is unambiguous -- every
 * flag is shown and children are parenthesized (extraneous parentheses
 * included) -- so it round-trips: parsing it with the metagrammar
 * (`grammar.bk`, which implements the same syntax) yields an equivalent
 * combinator.
 */
export const describeCombinator = (
    node: GrammarCombinator<any, any>,
): string => {
    // The lookup goes through the loose def type: indexing the table by a
    // not-yet-narrowed op cannot be typed precisely (the precise def for an
    // op is keyed by that op's own node shape).
    return (opDefs[node.op] as GrammarOpDef<any>).describe(node);
};
