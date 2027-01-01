import { freeze } from "lib0/object";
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
    rep,
    rule,
    sameline,
    seq,
    ssep,
    tag,
    try_,
} from "../combinatorFactory";
import { convertCall } from "./call";
import {
    directLeaves,
    fail,
    flattenedChildren,
    hasLeaf,
    kindOf,
    leafText,
    namedChildren,
    regexLiteral,
    stringValue,
    type MetagrammarOptions,
} from "./cst";
import type { AnyCombinator } from "../combinator";
import type { Node } from "../cst";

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
    let expectBranch = i === 0;
    for (; i < tokens.length; i++) {
        const token = tokens[i]!;
        if ("sep" in token) {
            if (expectBranch && branches.length > 0)
                fail("empty alternative branch beyond first");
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
export const convert = (
    node: Node,
    options?: MetagrammarOptions,
    exact = false,
): any => {
    const children = namedChildren(node);
    const child = (index: number, childExact = false): any =>
        convert(children[index]!, options, childExact);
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
            const value = Number(leafText(children[0]!));
            return hasLeaf(node, "-") ? -value : value;
        }
        case "cut":
            return children.length === 0 ? cut(1) : cut(child(0));
        case "die":
            return children.length === 0
                ? die("")
                : die(stringValue(children[0]!, options));
        case "keyword": {
            const options2 = children
                .slice(1)
                .map((child) => stringValue(child, options));
            return kw(child(0), ...options2);
        }
        case "opsym":
            return op(child(0), stringValue(children[1]!, options));
        case "rule_ref":
            return children.length === 1
                ? rule(child(0))
                : rule(child(0), ...itemsCombinators(children[1]!, options));
        case "param":
        case "ambient": {
            const make: any = kindOf(node) === "param" ? param : ambient;
            return children.length === 1
                ? make(child(0))
                : make(child(0), child(1));
        }
        case "bind":
            return bind(child(0), hasLeaf(node, "+"), child(1), child(2));
        case "tagged":
            return tag(child(0), child(1));
        case "prefix": {
            const symbol = directLeaves(node)[0]!.text!;
            const make = { ";": ignored, ">": donate, "<": adopt }[symbol]!;
            return make(child(0));
        }
        case "call":
            return convertCall(node, options, convert);
        case "try":
            return try_(itemsValue(children[0]!, options));
        case "items":
            return itemsCombinators(node, options);
        case "group": {
            if (children.length === 1 && kindOf(children[0]!) === "items")
                return itemsValue(children[0]!, options);
            if (hasLeaf(node, "//"))
                return if_(child(0, true), child(1, true), child(2, true));
            if (hasLeaf(node, "?") && hasLeaf(node, "="))
                return lookahead(true, child(0, true));
            if (hasLeaf(node, "?") && hasLeaf(node, "!"))
                return lookahead(false, child(0, true));
            if (hasLeaf(node, "+")) return nonempty(child(0, true));
            if (hasLeaf(node, "=")) return sameline(child(0, true));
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
            const postfix: Record<string, (c: any) => any> = {
                "?": opt,
                "*": (c) => rep(false, c),
                "+": (c) => rep(true, c),
            };
            for (; i < ops.length; i++)
                combinator = postfix[ops[i]!.text!]!(combinator);
            return combinator;
        }
        case "sequence": {
            const items = children.map((child) =>
                convert(child, options, exact),
            );
            if (items.length === 1) return items[0];
            if (exact) return seq(...items);
            return seq(
                ...items.flatMap((item, i) =>
                    i === 0 ? [item] : [rule("blank"), item],
                ),
            );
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
