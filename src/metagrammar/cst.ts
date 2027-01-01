import { freeze } from "lib0/object";
import type { AnyCombinator } from "../combinator";
import type { Node } from "../cst";

/** A metagrammar syntax or conversion error. */
export class MetagrammarError extends Error {
    constructor(message: string) {
        super(message);
        this.name = this.constructor.name;
    }
}

export const fail = (detail: string): never => {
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
export const flattenedChildren = (node: Node): Node[] => {
    const out: Node[] = [];
    for (const child of node.children) {
        if (child.type === null && child.text === null)
            out.push(...flattenedChildren(child));
        else out.push(child);
    }
    return out;
};
export const namedChildren = (node: Node): Node[] =>
    flattenedChildren(node).filter(
        (c) =>
            c.type !== null &&
            c.type !== "blank" &&
            c.type !== "blank_required" &&
            c.type !== "blank_sameline",
    );
export const directLeaves = (node: Node): Node[] =>
    flattenedChildren(node).filter((c) => c.type === null && c.text !== null);
export const leafText = (node: Node): string =>
    (node.text ?? "") + node.children.map(leafText).join("");
export const leafTexts = (node: Node): string[] =>
    directLeaves(node).map((c) => c.text!);
export const hasLeaf = (node: Node, text: string): boolean =>
    leafTexts(node).includes(text);
/** Rule name with any host prefix (mg_, metagrammar_) stripped. */
export const kindOf = (node: Node): string =>
    (node.type ?? "").replace(/^(mg_|metagrammar_)/, "");

export const stringValue = (
    node: Node,
    options?: MetagrammarOptions,
): string => {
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
 * "a/b" becomes "a/b", flags are reordered). The pattern is still validated.
 */
export const regexLiteral = (source: string, flags: string): AnyCombinator => {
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
