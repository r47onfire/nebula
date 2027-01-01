import type { GrammarCombinator } from "../combinator";
import type { Node } from "../cst";
import {
    die,
    ignored,
    nonempty,
    regex,
    rule,
    seq,
    tag,
} from "../combinatorFactory";
import type { Grammar } from "../grammar";
import { parseToCST } from "../parseToCST";
import { convert } from "./convert";
import {
    fail,
    kindOf,
    leafText,
    namedChildren,
    type MetagrammarOptions,
} from "./cst";
import { entry, metagrammar, type MetagrammarDoc } from "./grammar";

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
        regex(/(?!0\d)\d*/i),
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
 * `parseCombinator('%keyword="let" blank expr')`. Throws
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
