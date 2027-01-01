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
import {
    directLeaves,
    fail,
    kindOf,
    leafText,
    namedChildren,
    regexLiteral,
    stringValue,
    type MetagrammarOptions,
} from "./cst";
import type { AnyCombinator } from "../combinator";
import type { Node } from "../cst";

/** The node converter, passed in to avoid a circular import. */
export type Convert = (
    node: Node,
    options?: MetagrammarOptions,
    exact?: boolean,
) => any;

type SimpleArg =
    | ["string", string]
    | ["name", string]
    | ["number", number]
    | ["regex", AnyCombinator]
    | ["combinator", AnyCombinator];

/** One call argument, classified (see the call rule). */
const simpleArg = (
    node: Node,
    options: MetagrammarOptions | undefined,
    convert: Convert,
): SimpleArg => {
    const branches = namedChildren(node);
    const sequenceItems =
        branches.length === 1 ? namedChildren(branches[0]!) : [];
    const postfixNode = sequenceItems[0];
    if (
        branches.length !== 1 ||
        directLeaves(node).length > 0 ||
        kindOf(branches[0]!) !== "sequence" ||
        sequenceItems.length !== 1 ||
        namedChildren(postfixNode!).length !== 1 ||
        directLeaves(postfixNode!).length > 0
    )
        return ["combinator", convert(node, options)];
    const inner = namedChildren(namedChildren(postfixNode!)[0]!)[0]!;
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

const argCombinators = (args: SimpleArg[]): AnyCombinator[] =>
    args.map(argCombinator);
const argTexts = (args: SimpleArg[], callName: string): string[] =>
    args.map((arg) => argText(arg, callName));

type CallHandler = (args: SimpleArg[], callName: string) => AnyCombinator;

const unary =
    (make: (c: AnyCombinator) => AnyCombinator): CallHandler =>
    (args, callName) =>
        args.length === 1
            ? make(argCombinator(args[0]!))
            : fail(callName + "(...) needs one combinator");
const variadic =
    (make: (...items: AnyCombinator[]) => AnyCombinator): CallHandler =>
    (args) =>
        make(...argCombinators(args));
const noArgs =
    (make: () => AnyCombinator): CallHandler =>
    (args, callName) =>
        args.length === 0
            ? make()
            : fail(callName + "(...) takes no arguments");
/** Param/ambient: a name and an optional default combinator. */
const namedDefaultCall =
    (
        make: (name: string, defaultValue?: AnyCombinator) => AnyCombinator,
    ): CallHandler =>
    (args, callName) =>
        args.length < 1 || args.length > 2
            ? fail(callName + "(...) needs a name and optional default")
            : args.length === 1
              ? make(argText(args[0]!, callName))
              : make(argText(args[0]!, callName), argCombinator(args[1]!));

const callHandlers: Record<string, CallHandler> = {
    ignored: unary(ignored),
    donate: unary(donate),
    adopt: unary(adopt),
    opt: unary(opt),
    nonempty: unary(nonempty),
    sameline: unary(sameline),
    try_: unary(try_),
    try: unary(try_),
    seq: variadic(seq),
    alt: variadic(alt),
    altFirst: variadic(altFirst),
    nothing: noArgs(nothing),
    yes: noArgs(nothing),
    no: noArgs(alt),
    param: namedDefaultCall(param),
    ambient: namedDefaultCall(ambient),
    ssep: (args) =>
        args.length === 0
            ? fail("ssep(...) needs a separator")
            : ssep(argCombinator(args[0]!), ...argCombinators(args.slice(1))),
    rep: (args, callName) => {
        if (args.length < 2) fail("rep(...) needs required and a combinator");
        const required = argBoolean(args[0]!, callName);
        const items = argCombinators(args.slice(1));
        return items.length === 1
            ? rep(required, items[0]!)
            : (freeze({
                  op: "repeat",
                  items: freeze(items),
                  required,
              }) as AnyCombinator);
    },
    joined: (args, callName) =>
        args.length < 2 || args.length > 4
            ? fail("joined(...) needs joiner and element")
            : joined(
                  argCombinator(args[0]!),
                  argCombinator(args[1]!),
                  args[2] ? argBoolean(args[2], callName) : false,
                  args[3] ? argBoolean(args[3], callName) : false,
              ),
    if_: (args) =>
        args.length !== 3
            ? fail("if_(...) needs three combinators")
            : if_(
                  argCombinator(args[0]!),
                  argCombinator(args[1]!),
                  argCombinator(args[2]!),
              ),
    tag: (args, callName) =>
        args.length !== 2
            ? fail("tag(...) needs tag and combinator")
            : tag(argText(args[0]!, callName), argCombinator(args[1]!)),
    cut: (args) =>
        args.length === 0
            ? cut(1)
            : args.length === 1 && args[0]![0] === "number"
              ? cut(args[0]![1] as number)
              : fail("cut(...) needs a number"),
    lookahead: (args, callName) =>
        args.length !== 2
            ? fail("lookahead(...) needs positive and a combinator")
            : lookahead(
                  argBoolean(args[0]!, callName),
                  argCombinator(args[1]!),
              ),
    die: (args, callName) =>
        args.length !== 1
            ? fail("die(...) needs a message")
            : die(argText(args[0]!, callName)),
    bind: (args, callName) =>
        args.length !== 4
            ? fail("bind(...) needs name, extend, value, and body")
            : bind(
                  argText(args[0]!, callName),
                  argBoolean(args[1]!, callName),
                  argCombinator(args[2]!),
                  argCombinator(args[3]!),
              ),
    kw: (args, callName) => {
        const texts = argTexts(args, callName);
        if (texts.length === 0) return kw("keyword");
        if (texts.length === 1) return kw("keyword", texts[0]!);
        return kw(texts[0]!, ...texts.slice(1));
    },
    op: (args, callName) => {
        const texts = argTexts(args, callName);
        if (texts.length === 1) return op("operator", texts[0]!);
        if (texts.length === 2) return op(texts[0]!, texts[1]!);
        return fail('op(...) needs "sym" or "tag", "sym"');
    },
    lit: (args, callName) =>
        args.length !== 1
            ? fail("lit(...) needs one string")
            : lit(argText(args[0]!, callName)),
    rule: (args, callName) =>
        args.length === 0
            ? fail("rule(...) needs a rule name")
            : rule(
                  argText(args[0]!, callName),
                  ...argCombinators(args.slice(1)),
              ),
    regex: (args) =>
        args.length === 1 && args[0]![0] === "regex"
            ? args[0]![1]
            : args.length === 1 && args[0]![0] === "string"
              ? regexLiteral(args[0]![1] as string, "")
              : args.length === 2 &&
                  args[0]![0] === "string" &&
                  args[1]![0] === "string"
                ? regexLiteral(args[0]![1] as string, args[1]![1] as string)
                : fail('regex(...) needs /src/flags or "src"[, "flags"]'),
};
// `if` is an alias the grammar's blank-separated call form cannot spell
// (it is not in combinatorCallNames), but the adjacent form can.
callHandlers.if = callHandlers.if_!;

/** Convert a call node: `kw("x")`, `seq(a, b)`, `regex(/src/flags)`, ... */
export const convertCall = (
    node: Node,
    options: MetagrammarOptions | undefined,
    convert: Convert,
): AnyCombinator => {
    const children = namedChildren(node);
    const callName =
        children[0]!.type === "name"
            ? leafText(children[0]!)
            : directLeaves(node)[0]!.text!;
    const itemsNode =
        children[0]!.type === "name" ? children[1]! : children[0]!;
    const args = namedChildren(itemsNode).map((child) =>
        simpleArg(child, options, convert),
    );
    const handler = callHandlers[callName];
    if (!handler) fail("unknown combinator call " + callName + "(...)");
    return handler!(args, callName);
};
