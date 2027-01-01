import {
    combinatorCallNames,
    type AnyCombinator,
    type GrammarCombinator,
} from "../combinator";
import {
    alt,
    altFirst,
    lit,
    lookahead,
    nothing,
    opt,
    regex,
    rep,
    rule,
    seq,
    ssep,
} from "../combinatorFactory";
import type { Grammar } from "../grammar";

/** Metadata carried by {@link metagrammar} entries. */
export interface MetagrammarDoc {
    doc: string;
}

const blank = rule("blank");
/** A sequence with blanks between items, as most token sequences here are. */
const ssep_blank = (...items: AnyCombinator[]) => ssep(blank, ...items);

export const entry = (doc: string, def: AnyCombinator) =>
    ({ doc, def }) as { doc: string; def: GrammarCombinator<string, never> };

/** A $param/@ambient-style entry: sigil, name, optional `:primary` default. */
const namedDefault = (sigil: string, doc: string) =>
    entry(
        doc,
        seq(
            lit(sigil),
            rule("name_or_string"),
            opt(ssep_blank(rule("blank"), lit(":"), rule("primary"))),
        ),
    );

/** A parenthesized form: `( items )` with blanks between. */
const paren = (...items: AnyCombinator[]) =>
    ssep_blank(lit("("), ...items, lit(")"));

/** A `~tag="sym"` / `#tag=primary` entry: sigil, name, blank, `=`, rest. */
const namedEquals = (sigil: string, doc: string, ...rest: AnyCombinator[]) =>
    entry(
        doc,
        seq(
            lit(sigil),
            rule("name_or_string"),
            rule("blank"),
            ssep_blank(lit("="), ...rest),
        ),
    );

/** Call arguments: `( items )`, blanks allowed inside. */
const callArgs = seq(
    lit("("),
    rule("blank"),
    rule("items"),
    rule("blank"),
    lit(")"),
);

/** More alternatives after the first: `(blank sep blank sequence?)*`. */
const moreBranches = rep(
    false,
    seq(
        rule("blank"),
        altFirst(lit("||"), lit("|")),
        rule("blank"),
        opt(rule("sequence")),
    ),
);

/** One alternative branch and any that follow it. */
const branchSeq = seq(rule("sequence"), moreBranches);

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
 *     name                    rule reference, bare when unambiguous;
 *     <name>  <name(D, D)>    angle brackets when the name is quoted,
 *                             takes arguments, or is a combinator call
 *                             name (kw, seq, ...: bare before a group
 *                             it would reparse as that call)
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
 *     !depth                  cut; depth is a decimal integer
 *     (?=(D))  (?!(D))        positive / negative lookahead
 *     (+D)  (=D)              nonempty, sameline
 *     ()                      nothing
 *     [(D)]                   try
 *     ^"msg"                  die
 *
 * A tag or name (keyword/opsym/tag/rule/param/ambient/bind) is a bare name or a
 * JSON string: %"my tag"="a", <"my rule">, $"my param". A bare name alone is a
 * rule reference; <name> means the same and is always accepted.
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
    cut: entry(
        "A cut inside ''\\\\rule{...}'': ''!depth'', or ''!'' alone for cut(1).\n.parent primary",
        seq(lit("!"), opt(rule("number"))),
    ),
    number: entry("A decimal integer.\n.parent cut", regex(/\d+/i)),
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
    opsym: namedEquals(
        "~",
        "An operator symbol inside ''\\\\rule{...}'': ''~tag=\"sym\"''.\n.parent primary",
        rule("string"),
    ),
    rule_ref: entry(
        "A rule reference inside ''\\\\rule{...}'': ''<name>'' or ''<name(D, D)>'' with argument combinators; a bare name (see primary) means the same without arguments. The name may be quoted.\n.parent primary",
        ssep_blank(
            lit("<"),
            rule("name_or_string"),
            opt(paren(rule("items"))),
            lit(">"),
        ),
    ),
    param: namedDefault(
        "$",
        "A rule parameter inside ''\\\\rule{...}'': ''$name'' or ''$name:(D)'' with a default; the default may be any primary, as in ''$name:expr''.\n.parent primary",
    ),
    ambient: namedDefault(
        "@",
        "A dynamic parameter inside ''\\\\rule{...}'': ''@name'' or ''@name:(D)'' with a default; the default may be any primary, as in ''@name:expr''.\n.parent primary",
    ),
    bind: entry(
        "A dynamic binding inside ''\\\\rule{...}'': ''&name=(Dvalue)->(Dbody)'', or ''&+name=(D)->(D)'' to extend the outer binding. The value and body may be any primary.\n.parent primary",
        seq(
            lit("&"),
            opt(lit("+")),
            rule("name_or_string"),
            rule("blank"),
            ssep_blank(lit("="), rule("primary"), lit("->"), rule("primary")),
        ),
    ),
    tagged: namedEquals(
        "#",
        "A tagged combinator inside ''\\\\rule{...}'': ''#tag=(D)''; the child may be any primary, as in ''#tag=expr''.\n.parent primary",
        rule("primary"),
    ),
    prefix: entry(
        "An ignored, donate, or adopt prefix inside ''\\\\rule{...}'': '';(D)'', ''>(D)'', ''<(D)''; the child may be any primary, as in '';expr'', and the prefix binds tighter than postfix.\n.parent primary",
        altFirst(
            ...[";", ">", "<"].map((sigil) =>
                ssep_blank(lit(sigil), rule("primary")),
            ),
        ),
    ),
    call: entry(
        "A combinator call inside ''\\\\rule{...}'': ''kw(\"x\")'', ''op(\"x\")'', ''lit(\"x\")'', ''rule(name)'', ''regex(/src/flags)'' or ''regex(\"src\", \"flags\")''. kw/op also take an explicit tag first. An unknown name called adjacently is an error; separated by a blank it is juxtaposition with a grouped combinator.\n.parent primary",
        altFirst(
            seq(rule("name"), callArgs),
            seq(
                alt(...combinatorCallNames.map((name) => lit(name))),
                rule("blank_required"),
                callArgs,
            ),
        ),
    ),
    try: entry(
        "A try inside ''\\\\rule{...}'': ''[(D)]'', or ''[alternative]''; ''[D, D]'' tries an exact sequence and ''[]'' tries nothing.\n.parent primary",
        ssep_blank(lit("["), rule("items"), lit("]")),
    ),
    items: entry(
        "A comma-separated list of alternatives inside ''\\\\rule{...}'', possibly empty or a lone comma. Used by rule arguments, try, and calls; a trailing comma is allowed. Each item may itself be a space-separated sequence.\n.parent group",
        altFirst(
            seq(
                rule("alternative"),
                rep(
                    false,
                    seq(
                        rule("blank"),
                        ssep_blank(lit(","), rule("alternative")),
                    ),
                ),
                opt(seq(rule("blank"), lit(","))),
            ),
            seq(lit(",")),
            seq(nothing()),
        ),
    ),
    group: entry(
        "A parenthesized form inside ''\\\\rule{...}'': a grouped alternative ''( alt )'', a space-separated sequence ''(D D)'', empty/single sequences ''(,)''/''(D,)'', empty alternatives ''(|)''/''(||)'', lookahead ''(?=(D))''/''(?!(D))'', nonempty ''(+D)'', sameline ''(=D)'', if ''(?(Dcond) (Dtrue) // (Dfalse))'', or nothing ''()''.\n.parent primary",
        altFirst(
            paren(lit("?"), lit("="), rule("alternative")),
            paren(lit("?"), lit("!"), rule("alternative")),
            paren(
                lit("?"),
                rule("group"),
                rule("alternative"),
                lit("//"),
                rule("alternative"),
            ),
            paren(lit("+"), rule("alternative")),
            paren(lit("="), rule("alternative")),
            paren(rule("items")),
        ),
    ),
    suffix: entry(
        "A separator-sequence or joined suffix on a primary inside ''\\\\rule{...}'': ''primary@(D D)'' (no blank before ''@''; comma forms ''primary@(D, D)''/''primary@(,)''/''primary@(D,)'' also work) or ''primary.primary+'' with optional ''2''/''t'' flags (no blanks).\n.parent postfix",
        altFirst(
            seq(lit("@"), rule("blank"), paren(rule("items"))),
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
                ...[
                    "group",
                    "try",
                    "keyword",
                    "opsym",
                    "rule_ref",
                    "param",
                    "ambient",
                    "bind",
                    "tagged",
                    "prefix",
                    "cut",
                    "die",
                    "regex",
                    "call",
                ].map((name) => rule(name)),
                ...["string", "number", "name"].map((name) => seq(rule(name))),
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
                            moreBranches,
                        ),
                        branchSeq,
                    ),
                ),
            ),
            branchSeq,
        ),
    ),
};
