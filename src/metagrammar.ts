import { freeze } from "lib0/object";
import type { AnyCombinator, GrammarCombinator } from "./combinator";
import {
    adopt,
    alt,
    altFirst,
    ambient,
    bind,
    cut,
    die,
    donate,
    if_,
    ignored,
    joined,
    kw,
    lit,
    lookahead,
    nonempty,
    nothing,
    op,
    opt,
    param,
    regex,
    rep,
    rule,
    sameline,
    seq,
    ssep,
    tag,
    try_,
} from "./combinatorFactory";
import type { Node } from "./cst";
import type { Grammar } from "./grammar";
import { parseToCST } from "./parseToCST";

/** Metadata carried by {@link metagrammar} entries. */
export interface MetagrammarDoc {
    doc: string;
}

const blank = rule("blank");
/** A sequence with blanks between items, as most token sequences here are. */
const seqb = (...items: AnyCombinator[]) => ssep(blank, ...items);

const entry = (doc: string, def: AnyCombinator) =>
    ({ doc, def }) as { doc: string; def: GrammarCombinator<string, never> };

/**
 * The metagrammar: a grammar for combinator syntax, stored here in Nebula so
 * every consumer shares one definition. {@link describeCombinator} emits its
 * canonical form, and parsing that form back with this grammar (plus
 * {@link metagrammarCSTToCombinator}) yields exactly the combinator described.
 *
 * The rules reference four host rules they do not define -- `blank`,
 * `blank_required`, `name`, `string`, and `number` -- so the metagrammar is a
 * grammar fragment: spread it into a host grammar (renaming its own rules first
 * with {@link renameGrammar}, e.g. with an `mg_` prefix, to avoid conflicts)
 * and those references resolve against the host. {@link parseCombinator}
 * supplies standalone definitions of the host rules for direct use.
 *
 * Syntax (D is a child combinator; this is the canonical form
 * describeCombinator emits):
 *
 *     "x"                     lit, a JSON string
 *     /src/flags              regex literal (also regex(/src/flags) and
 *                             regex("src", "flags") / regex("src"))
 *     %tag="a"/"b"            keyword, options joined by / with no blanks;
 *                             %tag= is zero options
 *     ~tag="sym"              opsym
 *     ;(D)  >(D)  <(D)        ignored, donate, adopt
 *     <name>  <name(D, D)>    rule reference, with argument combinators
 *     $name  $name:(D)        param, with optional default
 *     @name  @name:(D)        ambient, with optional default
 *     &name=(D)->(D)          bind; &+name=(D)->(D) extends
 *     (D D D)  (,)  (D,)      sequence, space-separated (no blanks
 *                             inserted); comma forms for empty/single
 *     (Dsep)@(D D)            sequence with separator; (Dsep)@(,) and
 *                             (Dsep)@(D,) are the empty/single forms
 *     (D | D)  (D || D)       alternatives; || is first-match. Single
 *                             (D |) / (D ||), empty (|) / (||). A leading
 *                             pipe is allowed, for one alternative per
 *                             line; a second pipe makes an empty first
 *                             alternative: (| | D)
 *     (D)?  (D)star  (D)+     optional, repeat zero-or-more / one-or-more
 *     (D D, D, D)+            repeat over several items, each item a
 *                             space-separated sequence; (,)-star / (,)+
 *                             repeat over no items
 *     (Djoiner).(Delement)+   joined, with optional suffix 2 (require
 *                             two) then t (allow trailing): +2, +t, +2t
 *     (?(Dcond) (Dtrue) // (Dfalse))
 *                             if
 *     #tag=(D)                tag
 *     !depth                  cut (depth may be 0, negative, decimal,
 *                             exponent form, Infinity, or NaN)
 *     (?=(D))  (?!(D))        positive / negative lookahead
 *     (+D)  (=D)              nonempty, sameline
 *     ()                      nothing
 *     [(D)]                   try
 *     ^"msg"                  die
 *
 * A tag or name (keyword/opsym/tag/rule/param/ambient/bind) is a bare name or a
 * JSON string: %"my tag"="a", <"my rule">, $"my param".
 *
 * Human forms are looser. At the top level, juxtaposition is a sequence with a
 * blank rule inserted between items (inside delimiters, sequences are exact and
 * space-separated), | and || separate alternatives at any level (mixing them in
 * one group is an error), and postfix ?, *, + applies to the preceding primary.
 * A bare name is a rule reference, a string is a lit, /re/flags is a regex, and
 * [alternative] is try. The prefixes ; > < and #tag= apply to the following
 * primary and bind tighter than postfix, as do $name:primary and @name:primary:
 * ;expr? is opt(ignored(rule("expr"))). ! alone is cut(1), ^ alone is die(""),
 * and ^"msg" (adjacent) is die. The call forms kw("x") / op("x") / lit("x") /
 * rule(name) / regex(...) still work (kw/op also take an explicit tag first:
 * kw("keyword", "x")), as does a grouped ( alternative ). Adjacency matters
 * where it disambiguates: keyword options (%tag="a"/"b", no blanks), the
 * separator suffix primary@(items) (no blank before @), joined
 * primary.primary+flags (no blanks), and die ^"msg".
 */
export const metagrammar: Grammar<string, MetagrammarDoc> = {
    name_or_string: entry(
        "A bare name or a JSON string, naming a tag, rule, parameter, or binding inside ''\\\\rule{...}''.\n.parent primary",
        altFirst(seq(rule("name")), seq(rule("string"))),
    ),
    regex: entry(
        "A regex literal ''/src/flags'' inside ''\\\\rule{...}''; the pattern must be nonempty, so ''//'' stays available as the if separator.\n.parent primary",
        seq(regex(/\/(?:\[([^\]]|\\\])+\]|\\.|[^\\\/\n])+\/[dgimsuvy]*/)),
    ),
    depth: entry(
        "The depth of a cut ''!depth'' inside ''\\\\rule{...}'': a decimal number (possibly negative or in exponent form), ''Infinity'', or ''NaN''.\n.parent cut",
        altFirst(
            seq(opt(lit("-")), lit("Infinity")),
            seq(opt(lit("-")), lit("NaN")),
            seq(opt(lit("-")), rule("number")),
        ),
    ),
    cut: entry(
        "A cut inside ''\\\\rule{...}'': ''!depth'', or ''!'' alone for cut(1).\n.parent primary",
        seq(lit("!"), opt(rule("depth"))),
    ),
    die: entry(
        "A die inside ''\\\\rule{...}'': ''^\"msg\"'' with the message adjacent, or ''^'' alone for die(\"\").\n.parent primary",
        seq(lit("^"), opt(rule("string"))),
    ),
    keyword: entry(
        "A keyword inside ''\\\\rule{...}'': ''%tag=\"a\"/\"b\"'', options joined by ''/'' with no blanks; ''%tag='' has zero options.\n.parent primary",
        seq(
            lit("%"),
            rule("name_or_string"),
            lit("="),
            opt(seq(rule("string"), rep(false, seq(lit("/"), rule("string"))))),
        ),
    ),
    opsym: entry(
        "An operator symbol inside ''\\\\rule{...}'': ''~tag=\"sym\"''.\n.parent primary",
        seq(
            lit("~"),
            rule("name_or_string"),
            rule("blank"),
            seqb(lit("="), rule("string")),
        ),
    ),
    rule_ref: entry(
        "A rule reference inside ''\\\\rule{...}'': ''<name>'' or ''<name(D, D)>'' with argument combinators. The name may be quoted.\n.parent primary",
        seqb(
            lit("<"),
            rule("name_or_string"),
            opt(seqb(lit("("), rule("items"), lit(")"))),
            lit(">"),
        ),
    ),
    param: entry(
        "A rule parameter inside ''\\\\rule{...}'': ''$name'' or ''$name:(D)'' with a default; the default may be any primary, as in ''$name:expr''.\n.parent primary",
        seq(
            lit("$"),
            rule("name_or_string"),
            opt(seqb(rule("blank"), lit(":"), rule("primary"))),
        ),
    ),
    ambient: entry(
        "A dynamic parameter inside ''\\\\rule{...}'': ''@name'' or ''@name:(D)'' with a default; the default may be any primary, as in ''@name:expr''.\n.parent primary",
        seq(
            lit("@"),
            rule("name_or_string"),
            opt(seqb(rule("blank"), lit(":"), rule("primary"))),
        ),
    ),
    bind: entry(
        "A dynamic binding inside ''\\\\rule{...}'': ''&name=(Dvalue)->(Dbody)'', or ''&+name=(D)->(D)'' to extend the outer binding. The value and body may be any primary.\n.parent primary",
        seq(
            lit("&"),
            opt(lit("+")),
            rule("name_or_string"),
            rule("blank"),
            seqb(lit("="), rule("primary"), lit("->"), rule("primary")),
        ),
    ),
    tagged: entry(
        "A tagged combinator inside ''\\\\rule{...}'': ''#tag=(D)''; the child may be any primary, as in ''#tag=expr''.\n.parent primary",
        seq(
            lit("#"),
            rule("name_or_string"),
            rule("blank"),
            seqb(lit("="), rule("primary")),
        ),
    ),
    prefix: entry(
        "An ignored, donate, or adopt prefix inside ''\\\\rule{...}'': '';(D)'', ''>(D)'', ''<(D)''; the child may be any primary, as in '';expr'', and the prefix binds tighter than postfix.\n.parent primary",
        altFirst(
            seqb(lit(";"), rule("primary")),
            seqb(lit(">"), rule("primary")),
            seqb(lit("<"), rule("primary")),
        ),
    ),
    call: entry(
        "A combinator call inside ''\\\\rule{...}'': ''kw(\"x\")'', ''op(\"x\")'', ''lit(\"x\")'', ''rule(name)'', ''regex(/src/flags)'' or ''regex(\"src\", \"flags\")''. kw/op also take an explicit tag first. An unknown name called adjacently is an error; separated by a blank it is juxtaposition with a grouped combinator.\n.parent primary",
        altFirst(
            seq(
                rule("name"),
                lit("("),
                rule("blank"),
                rule("items"),
                rule("blank"),
                lit(")"),
            ),
            seq(
                alt(
                    lit("kw"),
                    lit("op"),
                    lit("lit"),
                    lit("rule"),
                    lit("regex"),
                    lit("ignored"),
                    lit("donate"),
                    lit("adopt"),
                    lit("opt"),
                    lit("rep"),
                    lit("seq"),
                    lit("ssep"),
                    lit("alt"),
                    lit("altFirst"),
                    lit("joined"),
                    lit("if_"),
                    lit("tag"),
                    lit("cut"),
                    lit("lookahead"),
                    lit("nonempty"),
                    lit("sameline"),
                    lit("nothing"),
                    lit("try_"),
                    lit("die"),
                    lit("param"),
                    lit("ambient"),
                    lit("bind"),
                    lit("yes"),
                    lit("no"),
                ),
                rule("blank_required"),
                lit("("),
                rule("blank"),
                rule("items"),
                rule("blank"),
                lit(")"),
            ),
        ),
    ),
    try: entry(
        "A try inside ''\\\\rule{...}'': ''[(D)]'', or ''[alternative]''; ''[D, D]'' tries an exact sequence and ''[]'' tries nothing.\n.parent primary",
        seqb(lit("["), rule("items"), lit("]")),
    ),
    items: entry(
        "A comma-separated list of alternatives inside ''\\\\rule{...}'', possibly empty or a lone comma. Used by rule arguments, try, and calls; a trailing comma is allowed. Each item may itself be a space-separated sequence.\n.parent group",
        altFirst(
            seq(
                rule("alternative"),
                rep(
                    false,
                    seq(rule("blank"), seqb(lit(","), rule("alternative"))),
                ),
                opt(seq(rule("blank"), lit(","))),
            ),
            seq(lit(",")),
            seq(nothing()),
        ),
    ),
    group: entry(
        "A parenthesized form inside ''\\rule{...}'': a grouped alternative ''( alt )'', a space-separated sequence ''(D D)'', empty/single sequences ''(,)''/''(D,)'', empty alternatives ''(|)''/''(||)'', lookahead ''(?=(D))''/''(?!(D))'', nonempty ''(+D)'', sameline ''(=D)'', if ''(?(Dcond) (Dtrue) // (Dfalse))'', or nothing ''()''.\n.parent primary",
        altFirst(
            seqb(lit("("), lit("?"), lit("="), rule("alternative"), lit(")")),
            seqb(lit("("), lit("?"), lit("!"), rule("alternative"), lit(")")),
            seqb(
                lit("("),
                lit("?"),
                rule("group"),
                rule("alternative"),
                lit("//"),
                rule("alternative"),
                lit(")"),
            ),
            seqb(lit("("), lit("+"), rule("alternative"), lit(")")),
            seqb(lit("("), lit("="), rule("alternative"), lit(")")),
            seqb(lit("("), rule("items"), lit(")")),
        ),
    ),
    suffix: entry(
        "A separator-sequence or joined suffix on a primary inside ''\\\\rule{...}'': ''primary@(D D)'' (no blank before ''@''; comma forms ''primary@(D, D)''/''primary@(,)''/''primary@(D,)'' also work) or ''primary.primary+'' with optional ''2''/''t'' flags (no blanks).\n.parent postfix",
        altFirst(
            seq(
                lit("@"),
                rule("blank"),
                seqb(lit("("), rule("items"), lit(")")),
            ),
            seq(
                lit("."),
                rule("primary"),
                lit("+"),
                opt(lit("2")),
                opt(
                    seq(
                        lit("t"),
                        lookahead(false, regex(/[\p{XID_Continue}]/u)),
                    ),
                ),
            ),
        ),
    ),
    primary: entry(
        "One combinator primary inside ''\\\\rule{...}'': a string (lit), a name (rule reference), a regex, a call, a grouped form, try, or a symbolic form (%keyword, ~opsym, <rule>, $param, @ambient, &bind, #tag=, ;/>/< prefix, !cut, ^die).\n.parent postfix",
        seq(
            altFirst(
                rule("group"),
                rule("try"),
                rule("keyword"),
                rule("opsym"),
                rule("rule_ref"),
                rule("param"),
                rule("ambient"),
                rule("bind"),
                rule("tagged"),
                rule("prefix"),
                rule("cut"),
                rule("die"),
                rule("regex"),
                rule("call"),
                seq(rule("string")),
                seq(rule("number")),
                seq(rule("name")),
            ),
        ),
    ),
    postfix: entry(
        "A primary inside ''\\\\rule{...}'' with an optional separator/joined suffix and ''?''/''\\\\*''/''+'' postfixes. On a comma group, the first ''\\\\*''/''+'' repeats over the group's items directly: ''(D D, D, D)+''.\n.parent sequence",
        seq(
            rule("primary"),
            opt(rule("suffix")),
            rep(false, seq(rule("blank"), alt(lit("?"), lit("*"), lit("+")))),
        ),
    ),
    sequence: entry(
        "A sequence of postfix items inside ''\\\\rule{...}''. Inside delimiters it is exact and space-separated; at the top level blanks are inserted between items.\n.parent alternative",
        seq(rule("postfix"), rep(false, seq(rule("blank"), rule("postfix")))),
    ),
    alternative: entry(
        "Alternatives inside ''\\\\rule{...}'', separated by ''|'' (longest match) or ''||'' (first match); mixing the two in one group is an error. A leading pipe is allowed (one alternative per line), a second pipe makes an empty first alternative, a lone separator is the empty alternative, and a trailing separator makes a single-option alternative.\n.parent reader_macro",
        altFirst(
            // leading pipe: | a | b, || a || b, | | b (empty first), |
            seq(
                altFirst(lit("||"), lit("|")),
                rule("blank"),
                opt(
                    altFirst(
                        // empty first alternative: a second separator
                        seq(
                            altFirst(lit("||"), lit("|")),
                            rule("blank"),
                            rule("sequence"),
                            rep(
                                false,
                                seq(
                                    rule("blank"),
                                    altFirst(lit("||"), lit("|")),
                                    rule("blank"),
                                    opt(rule("sequence")),
                                ),
                            ),
                        ),
                        seq(
                            rule("sequence"),
                            rep(
                                false,
                                seq(
                                    rule("blank"),
                                    altFirst(lit("||"), lit("|")),
                                    rule("blank"),
                                    opt(rule("sequence")),
                                ),
                            ),
                        ),
                    ),
                ),
            ),
            seq(
                rule("sequence"),
                rep(
                    false,
                    seq(
                        rule("blank"),
                        altFirst(lit("||"), lit("|")),
                        rule("blank"),
                        opt(rule("sequence")),
                    ),
                ),
            ),
        ),
    ),
};

/** A metagrammar syntax or conversion error. */
export class MetagrammarError extends Error {
    constructor(message: string) {
        super(message);
        this.name = this.constructor.name;
    }
}

const fail = (detail: string): never => {
    throw new MetagrammarError(detail);
};

/** Options for {@link metagrammarCSTToCombinator} and {@link parseCombinator}. */
export interface MetagrammarOptions {
    /**
     * Value of a host string node, when the host's string rule produces
     * something the default decoder cannot handle (e.g. Backolon rich strings
     * with interpolation, which must be evaluated). Return undefined to fall
     * through to the default decoder.
     */
    stringValue?: (node: Node) => string | undefined;
}

/**
 * Direct children with unnamed wrapper nodes flattened away: a host may hand us
 * a condensed CST (Backolon does) or a raw parseToCST tree, where every
 * sequence/alternative level wraps its children in a type-null node. Named
 * subtrees are not descended into.
 */
const flattenedChildren = (node: Node): Node[] => {
    const out: Node[] = [];
    for (const child of node.children) {
        if (child.type === null && child.text === null)
            out.push(...flattenedChildren(child));
        else out.push(child);
    }
    return out;
};
const namedChildren = (node: Node): Node[] =>
    flattenedChildren(node).filter(
        (c) =>
            c.type !== null &&
            c.type !== "blank" &&
            c.type !== "blank_required" &&
            c.type !== "blank_sameline",
    );
const directLeaves = (node: Node): Node[] =>
    flattenedChildren(node).filter((c) => c.type === null && c.text !== null);
const leafText = (node: Node): string =>
    (node.text ?? "") + node.children.map(leafText).join("");
const leafTexts = (node: Node): string[] =>
    directLeaves(node).map((c) => c.text!);
const hasLeaf = (node: Node, text: string): boolean =>
    leafTexts(node).includes(text);
/** Rule name with any host prefix (mg_, metagrammar_) stripped. */
const kindOf = (node: Node): string =>
    (node.type ?? "").replace(/^(mg_|metagrammar_)/, "");

const stringValue = (node: Node, options?: MetagrammarOptions): string => {
    const hosted = options?.stringValue?.(node);
    if (hosted !== undefined) return hosted;
    // standalone string rule: one leaf holding the quoted text
    if (node.type === "string" && namedChildren(node).length === 0) {
        const raw = leafText(node);
        if (raw.startsWith('"')) {
            try {
                return JSON.parse(raw);
            } catch {
                return fail("bad string " + raw);
            }
        }
        if (raw.startsWith("'"))
            return raw.slice(1, -1).replace(/\\(.)/gs, "$1");
        return raw;
    }
    return fail("bad string");
};

/**
 * A literal combinator for a regex source/flags pair, preserved exactly as
 * written (the regex() factory would normalize both through a RegExp: source
 * "a/b" becomes "a\/b", flags are reordered). The pattern is still validated.
 */
const regexLiteral = (source: string, flags: string): AnyCombinator => {
    try {
        new RegExp(source, flags);
    } catch {
        fail("invalid regex /" + source + "/" + flags);
    }
    return freeze({
        op: "literal",
        pattern: freeze([source, flags] as const),
    }) as AnyCombinator;
};

const itemsCombinators = (node: Node, options?: MetagrammarOptions): any[] =>
    namedChildren(node).map((child) => convert(child, options, true));

/**
 * A parenthesized/bracketed items list as one combinator: a comma makes it an
 * exact sequence of the items, no comma and one item is that item (itself
 * possibly a space-separated sequence), and no items at all is nothing. A lone
 * comma is the empty sequence.
 */
const itemsValue = (node: Node, options?: MetagrammarOptions): any => {
    const values = itemsCombinators(node, options);
    if (hasLeaf(node, ",")) return seq(...values);
    if (values.length === 0) return nothing();
    return values[0];
};

/**
 * The items of a separator sequence: comma forms list them directly; the space
 * form @(a b c) is one alternative whose sequence items are the separator
 * sequence's items.
 */
const ssepItems = (node: Node, options?: MetagrammarOptions): any[] => {
    if (hasLeaf(node, ",")) return itemsCombinators(node, options);
    const values = itemsCombinators(node, options);
    if (values.length === 0) return [];
    const only = values[0];
    if (only?.op === "sequence" && only.separator === undefined)
        return [...only.items];
    return values;
};

type SimpleArg =
    | ["string", string]
    | ["name", string]
    | ["number", number]
    | ["regex", AnyCombinator]
    | ["combinator", AnyCombinator];

/** One call argument, classified (see the call rule). */
const simpleArg = (node: Node, options?: MetagrammarOptions): SimpleArg => {
    const branches = namedChildren(node);
    if (
        branches.length !== 1 ||
        directLeaves(node).length > 0 ||
        kindOf(branches[0]!) !== "sequence"
    )
        return ["combinator", convert(node, options)];
    const sequenceItems = namedChildren(branches[0]!);
    if (sequenceItems.length !== 1)
        return ["combinator", convert(node, options)];
    const postfixNode = sequenceItems[0]!;
    if (
        namedChildren(postfixNode).length !== 1 ||
        directLeaves(postfixNode).length > 0
    )
        return ["combinator", convert(node, options)];
    const inner = namedChildren(namedChildren(postfixNode)[0]!)[0]!;
    if (
        inner.type === "i_string" ||
        inner.type === "r_string" ||
        inner.type === "string"
    )
        return ["string", stringValue(inner, options)];
    if (inner.type === "name") return ["name", leafText(inner)];
    if (inner.type === "number") return ["number", Number(leafText(inner))];
    if (kindOf(inner) === "regex") return ["regex", convert(inner, options)];
    return ["combinator", convert(node, options)];
};

const argText = (arg: SimpleArg, callName: string): string =>
    arg[0] === "string" || arg[0] === "name"
        ? arg[1]
        : fail(callName + "(...) arguments must be strings or names");
const argCombinator = (arg: SimpleArg): AnyCombinator =>
    arg[0] === "string"
        ? lit(arg[1])
        : arg[0] === "name"
          ? rule(arg[1])
          : arg[0] === "number"
            ? fail("a number is not a combinator")
            : arg[1];
const argBoolean = (arg: SimpleArg, callName: string): boolean =>
    arg[0] === "name" && ["true", "yes"].includes(arg[1])
        ? true
        : arg[0] === "name" && ["false", "no"].includes(arg[1])
          ? false
          : fail(callName + "(...) needs true or false");

const convertAlternative = (
    node: Node,
    options?: MetagrammarOptions,
    exact = false,
): any => {
    // Token stream: sequence nodes and separator leaves, in order.
    type Token = { sep: string } | { branch: any };
    const tokens: Token[] = [];
    for (const child of flattenedChildren(node)) {
        if (child.type === null) {
            if (child.text === "|" || child.text === "||")
                tokens.push({ sep: child.text });
        } else if (kindOf(child) === "sequence") {
            tokens.push({ branch: convert(child, options, exact) });
        }
    }
    const seps = tokens.flatMap((t) => ("sep" in t ? [t.sep] : []));
    if (seps.length === 0) return (tokens[0] as { branch: any }).branch;
    for (const sep of seps)
        if (sep !== seps[0])
            fail("cannot mix | and || in one alternative group");
    const first = seps[0] === "||";
    const branches: any[] = [];
    let i = 0;
    // leading separator: introducer, unless a second separator follows,
    // which makes an empty first alternative
    if ("sep" in tokens[0]!) {
        i = 1;
        if (tokens.length > 1 && "sep" in tokens[1]!) {
            branches.push(nothing());
            i = 2;
        }
    }
    let expectBranch =
        branches.length === 0 && i === 0
            ? true
            : i < tokens.length && !("sep" in tokens[i]!);
    if (i === 0) expectBranch = true;
    for (; i < tokens.length; i++) {
        const token = tokens[i]!;
        if ("sep" in token) {
            if (expectBranch && branches.length > 0)
                fail("empty alternative branch; do not mix or double | and ||");
            expectBranch = true;
        } else {
            branches.push(token.branch);
            expectBranch = false;
        }
    }
    // a trailing separator (expectBranch at the end) only marks the
    // group as an alternative; it adds no branch. A lone separator has
    // no branches at all: the empty alternative.
    return first ? altFirst(...branches) : alt(...branches);
};

/**
 * Convert one node. `exact` is true inside delimiters (parentheses, brackets,
 * argument lists), where sequences are exact; at the top level juxtaposition
 * inserts a blank rule between items instead.
 */
const convert = (
    node: Node,
    options?: MetagrammarOptions,
    exact = false,
): any => {
    const children = namedChildren(node);
    switch (kindOf(node)) {
        case "name_or_string": {
            const child = children[0]!;
            return child.type === "name"
                ? leafText(child)
                : stringValue(child, options);
        }
        case "regex": {
            const raw = leafText(node);
            let i = 1;
            while (i < raw.length && raw[i] !== "/") {
                if (raw[i] === "\\") i += 2;
                else if (raw[i] === "[") {
                    i++;
                    while (i < raw.length && raw[i] !== "]")
                        i += raw[i] === "\\" ? 2 : 1;
                    i++;
                } else i++;
            }
            return regexLiteral(raw.slice(1, i), raw.slice(i + 1));
        }
        case "depth": {
            if (hasLeaf(node, "Infinity"))
                return hasLeaf(node, "-") ? -Infinity : Infinity;
            if (hasLeaf(node, "NaN")) return NaN;
            const value = Number(leafText(children[0]!));
            return hasLeaf(node, "-") ? -value : value;
        }
        case "cut":
            return children.length === 0
                ? cut(1)
                : cut(convert(children[0]!, options));
        case "die":
            return children.length === 0
                ? die("")
                : die(stringValue(children[0]!, options));
        case "keyword": {
            const options2 = children
                .slice(1)
                .map((child) => stringValue(child, options));
            return kw(convert(children[0]!, options), ...options2);
        }
        case "opsym":
            return op(
                convert(children[0]!, options),
                stringValue(children[1]!, options),
            );
        case "rule_ref":
            return children.length === 1
                ? rule(convert(children[0]!, options))
                : rule(
                      convert(children[0]!, options),
                      ...itemsCombinators(children[1]!, options),
                  );
        case "param":
            return children.length === 1
                ? param(convert(children[0]!, options))
                : param(
                      convert(children[0]!, options),
                      convert(children[1]!, options),
                  );
        case "ambient":
            return children.length === 1
                ? ambient(convert(children[0]!, options))
                : ambient(
                      convert(children[0]!, options),
                      convert(children[1]!, options),
                  );
        case "bind":
            return bind(
                convert(children[0]!, options),
                hasLeaf(node, "+"),
                convert(children[1]!, options),
                convert(children[2]!, options),
            );
        case "tagged":
            return tag(
                convert(children[0]!, options),
                convert(children[1]!, options),
            );
        case "prefix": {
            const symbol = directLeaves(node)[0]!.text;
            const child = convert(children[0]!, options);
            if (symbol === ";") return ignored(child);
            if (symbol === ">") return donate(child);
            return adopt(child);
        }
        case "call": {
            const callName =
                children[0]!.type === "name"
                    ? leafText(children[0]!)
                    : directLeaves(node)[0]!.text!;
            const itemsNode =
                children[0]!.type === "name" ? children[1]! : children[0]!;
            const args = namedChildren(itemsNode).map((child) =>
                simpleArg(child, options),
            );
            const unary: Record<string, (c: AnyCombinator) => AnyCombinator> = {
                ignored,
                donate,
                adopt,
                opt,
                nonempty,
                sameline,
                try_: try_,
                try: try_,
            };
            if (callName in unary) {
                if (args.length !== 1)
                    fail(callName + "(...) needs one combinator");
                return unary[callName]!(argCombinator(args[0]!));
            }
            if (callName === "seq") return seq(...args.map(argCombinator));
            if (callName === "ssep") {
                if (args.length === 0) fail("ssep(...) needs a separator");
                return ssep(
                    argCombinator(args[0]!),
                    ...args.slice(1).map(argCombinator),
                );
            }
            if (callName === "alt") return alt(...args.map(argCombinator));
            if (callName === "altFirst")
                return altFirst(...args.map(argCombinator));
            if (callName === "rep") {
                if (args.length < 2)
                    fail("rep(...) needs required and a combinator");
                const required = argBoolean(args[0]!, callName);
                const items = args.slice(1).map(argCombinator);
                return items.length === 1
                    ? rep(required, items[0]!)
                    : (freeze({
                          op: "repeat",
                          items: freeze(items),
                          required,
                      }) as AnyCombinator);
            }
            if (callName === "joined") {
                if (args.length < 2 || args.length > 4)
                    fail("joined(...) needs joiner and element");
                return joined(
                    argCombinator(args[0]!),
                    argCombinator(args[1]!),
                    args[2] ? argBoolean(args[2], callName) : false,
                    args[3] ? argBoolean(args[3], callName) : false,
                );
            }
            if (callName === "if_" || callName === "if") {
                if (args.length !== 3) fail("if_(...) needs three combinators");
                return if_(
                    argCombinator(args[0]!),
                    argCombinator(args[1]!),
                    argCombinator(args[2]!),
                );
            }
            if (callName === "tag") {
                if (args.length !== 2)
                    fail("tag(...) needs tag and combinator");
                return tag(
                    argText(args[0]!, callName),
                    argCombinator(args[1]!),
                );
            }
            if (callName === "cut") {
                if (args.length === 0) return cut(1);
                if (args.length === 1 && args[0]![0] === "number")
                    return cut(args[0]![1] as number);
                return fail("cut(...) needs a number");
            }
            if (callName === "lookahead") {
                if (args.length !== 2)
                    fail("lookahead(...) needs positive and a combinator");
                return lookahead(
                    argBoolean(args[0]!, callName),
                    argCombinator(args[1]!),
                );
            }
            if (callName === "nothing" || callName === "yes") {
                if (args.length !== 0)
                    fail(callName + "(...) takes no arguments");
                return nothing();
            }
            if (callName === "no") {
                if (args.length !== 0) fail("no(...) takes no arguments");
                return alt();
            }
            if (callName === "die") {
                if (args.length !== 1) fail("die(...) needs a message");
                return die(argText(args[0]!, callName));
            }
            if (callName === "param" || callName === "ambient") {
                if (args.length < 1 || args.length > 2)
                    fail(callName + "(...) needs a name and optional default");
                const make: any = callName === "param" ? param : ambient;
                return args.length === 1
                    ? make(argText(args[0]!, callName))
                    : make(
                          argText(args[0]!, callName),
                          argCombinator(args[1]!),
                      );
            }
            if (callName === "bind") {
                if (args.length !== 4)
                    fail("bind(...) needs name, extend, value, and body");
                return bind(
                    argText(args[0]!, callName),
                    argBoolean(args[1]!, callName),
                    argCombinator(args[2]!),
                    argCombinator(args[3]!),
                );
            }
            if (!["kw", "op", "lit", "rule", "regex"].includes(callName))
                fail("unknown combinator call " + callName + "(...)");
            if (callName === "kw") {
                const texts = args.map((arg) => argText(arg, callName));
                if (texts.length === 0) return kw("keyword");
                if (texts.length === 1) return kw("keyword", texts[0]!);
                return kw(texts[0]!, ...texts.slice(1));
            }
            if (callName === "op") {
                const texts = args.map((arg) => argText(arg, callName));
                if (texts.length === 1) return op("operator", texts[0]!);
                if (texts.length === 2) return op(texts[0]!, texts[1]!);
                return fail('op(...) needs "sym" or "tag", "sym"');
            }
            if (callName === "lit") {
                if (args.length !== 1) fail("lit(...) needs one string");
                return lit(argText(args[0]!, callName));
            }
            if (callName === "rule") {
                if (args.length === 0) fail("rule(...) needs a rule name");
                return rule(
                    argText(args[0]!, callName),
                    ...args.slice(1).map(argCombinator),
                );
            }
            // regex
            if (args.length === 1 && args[0]![0] === "regex")
                return args[0]![1];
            if (args.length === 1 && args[0]![0] === "string")
                return regexLiteral(args[0]![1] as string, "");
            if (
                args.length === 2 &&
                args[0]![0] === "string" &&
                args[1]![0] === "string"
            )
                return regexLiteral(
                    args[0]![1] as string,
                    args[1]![1] as string,
                );
            return fail('regex(...) needs /src/flags or "src"[, "flags"]');
        }
        case "try":
            return try_(itemsValue(children[0]!, options));
        case "items":
            return itemsCombinators(node, options);
        case "group": {
            if (children.length === 1 && kindOf(children[0]!) === "items")
                return itemsValue(children[0]!, options);
            if (hasLeaf(node, "//"))
                return if_(
                    convert(children[0]!, options, true),
                    convert(children[1]!, options, true),
                    convert(children[2]!, options, true),
                );
            if (hasLeaf(node, "?") && hasLeaf(node, "="))
                return lookahead(true, convert(children[0]!, options, true));
            if (hasLeaf(node, "?") && hasLeaf(node, "!"))
                return lookahead(false, convert(children[0]!, options, true));
            if (hasLeaf(node, "+"))
                return nonempty(convert(children[0]!, options, true));
            if (hasLeaf(node, "="))
                return sameline(convert(children[0]!, options, true));
            return fail("bad parenthesized form");
        }
        case "suffix":
            return fail("a separator/joined suffix needs a primary before it");
        case "primary": {
            const child = children[0]!;
            if (
                child.type === "i_string" ||
                child.type === "r_string" ||
                child.type === "string"
            )
                return lit(stringValue(child, options));
            if (child.type === "name") return rule(leafText(child));
            if (child.type === "number")
                return fail("a number is not a combinator");
            return convert(child, options, exact);
        }
        case "postfix": {
            const primaryNode = children[0]!;
            let combinator = convert(primaryNode, options);
            const suffixNode = children.find(
                (child) => kindOf(child) === "suffix",
            );
            if (suffixNode) {
                if (hasLeaf(suffixNode, "@")) {
                    combinator = ssep(
                        combinator,
                        ...ssepItems(namedChildren(suffixNode)[0]!, options),
                    );
                } else {
                    combinator = joined(
                        combinator,
                        convert(namedChildren(suffixNode)[0]!, options),
                        hasLeaf(suffixNode, "2"),
                        hasLeaf(suffixNode, "t"),
                    );
                }
            }
            const ops = directLeaves(node);
            let i = 0;
            // (a b c, d, e)+ / (a, b)* repeats over the comma group's
            // items directly; a further postfix repeats that repeat.
            if (
                !suffixNode &&
                ops.length >= 1 &&
                (ops[0]!.text === "*" || ops[0]!.text === "+")
            ) {
                const inner = namedChildren(primaryNode);
                if (inner.length === 1 && kindOf(inner[0]!) === "group") {
                    const groupChildren = namedChildren(inner[0]!);
                    if (
                        groupChildren.length === 1 &&
                        kindOf(groupChildren[0]!) === "items" &&
                        hasLeaf(groupChildren[0]!, ",")
                    ) {
                        combinator = freeze({
                            op: "repeat",
                            items: freeze(
                                itemsCombinators(groupChildren[0]!, options),
                            ),
                            required: ops[0]!.text === "+",
                        }) as AnyCombinator;
                        i = 1;
                    }
                }
            }
            for (; i < ops.length; i++) {
                const opText = ops[i]!.text;
                if (opText === "?") combinator = opt(combinator);
                else if (opText === "*") combinator = rep(false, combinator);
                else if (opText === "+") combinator = rep(true, combinator);
            }
            return combinator;
        }
        case "sequence": {
            const items = children.map((child) =>
                convert(child, options, exact),
            );
            if (items.length === 1) return items[0];
            if (exact) return seq(...items);
            const spaced: any[] = [];
            items.forEach((item, i) => {
                if (i > 0) spaced.push(rule("blank"));
                spaced.push(item);
            });
            return seq(...spaced);
        }
        case "alternative":
            return convertAlternative(node, options, exact);
        default:
            return fail("not a metagrammar node: " + String(node.type));
    }
};

/**
 * Convert a metagrammar CST node (from {@link metagrammar} rules, under any
 * renaming prefix) into the combinator it describes. This is the run handler a
 * host grammar attaches to the spread metagrammar rules.
 */
export const metagrammarCSTToCombinator = (
    node: Node,
    options?: MetagrammarOptions,
): AnyCombinator => convert(node, options);

/** Standalone host rules for {@link parseCombinator}. */
const standaloneGrammar: Grammar<string, MetagrammarDoc> = {
    ...metagrammar,
    blank: entry("Whitespace.", ignored(regex(/\s*/))),
    blank_required: entry(
        "Whitespace, at least one character.",
        nonempty(rule("blank")),
    ),
    name: entry(
        "An identifier.",
        tag("name", regex(/[_\p{XID_Start}][_\p{XID_Continue}]*/u)),
    ),
    string: entry(
        "A quoted string.",
        regex(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/s),
    ),
    number: entry(
        "A decimal number.",
        regex(/((?!0\d)\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i),
    ),
    combinator_entry: entry(
        "One combinator, with surrounding blanks.",
        seq(rule("blank"), rule("alternative"), rule("blank")),
    ),
    BAD: entry("Error recovery.", die("bad combinator syntax")),
};

/**
 * Parse one combinator from metagrammar syntax and return it: the helper for
 * defining grammar rules in metagrammar text instead of factory calls, e.g.
 * `parseCombinator('%keyword="let" <blank> <expr>')`. Throws
 * {@link MetagrammarError} on bad syntax.
 */
export const parseCombinator = <
    R extends string = string,
    P extends string = never,
>(
    source: string,
    options?: MetagrammarOptions,
): GrammarCombinator<R, P> => {
    const cst = parseToCST(
        source,
        new URL("metagrammar:"),
        0,
        "combinator_entry",
        standaloneGrammar,
        "combinator_entry",
        "BAD",
    );
    const bad = (node: Node): boolean =>
        node.type === "BAD" ||
        node.errorExpected !== undefined ||
        node.children.some(bad);
    if (bad(cst) || leafText(cst) !== source)
        fail("bad combinator syntax: " + source);
    const alternative = namedChildren(cst).find(
        (child) => kindOf(child) === "alternative",
    );
    if (!alternative) fail("bad combinator syntax: " + source);
    return convert(alternative!, options) as GrammarCombinator<R, P>;
};
