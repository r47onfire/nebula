# Functions

## combinatorFactory

### `lit`
Matches the literal string `str` exactly; produces a leaf holding that text.
```ts
lit(str: string): GrammarCombinator<never, never>
```
**Parameters:**
- `str: string`
**Returns:** `GrammarCombinator<never, never>`

### `regex`
Matches the regex `pattern` anchored at the current position (the engine adds
the sticky `y` flag); produces a leaf holding the matched text.
```ts
regex(pattern: RegExp): GrammarCombinator<never, never>
```
**Parameters:**
- `pattern: RegExp`
**Returns:** `GrammarCombinator<never, never>`

### `kw`
Matches any one of the given options between regex `\b` separators; the
result is tagged with tag and CSTNode.ignored | ignored.
```ts
kw(tag: string, options: string[]): GrammarCombinator<never, never>
```
**Parameters:**
- `tag: string`
- `options: string[]`
**Returns:** `GrammarCombinator<never, never>`

### `op`
Matches this operator, but also asserts that it doesn't also simultaneously
match any other longer operator defined elsewhere in the grammar.
```ts
op(tag: string, op: string): GrammarCombinator<never, never>
```
**Parameters:**
- `tag: string`
- `op: string`
**Returns:** `GrammarCombinator<never, never>`

### `ignored`
Parses `node` but flags the result CSTNode.ignored | ignored: its text
stays in the CST (so concatenating all leaves still reproduces the source)
but marks it as ok to be dropped later, when you lower the CST to an AST.
```ts
ignored<R, P>(node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `donate`
Parses `node` and marks the resulting CST node as a name donor for the
nearest enclosing adopt: if the donated node lands as a direct child
of the node an `adopt` produces, that node takes the donor's type as its own
name, and the donor is flagged CSTNode.ignored | ignored (they stay in
the tree, so the source is still reproduced exactly, but they are dropped
when the CST is condensed) while any named children it captured are promoted
into the adopted node in its place. A donated node that never lands as a
direct child of an adopted node has no effect.
```ts
donate<R, P>(node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `adopt`
Parses `node`; if the result is an unnamed container with a direct child that
was marked by donate, the container adopts that child's type as its
own name (and the child dissolves into it; see donate). Named nodes,
leaves, error nodes, and containers with no donated child pass through
unchanged. This is how a shared parameterized rule (such as a generic
binary-operator rule) can produce nodes named after the specific thing that
matched inside it.
```ts
adopt<R, P>(node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `rule`
Invokes the named rule from the grammar; the result is wrapped in a node
CSTNode.type | typed `ruleName`, unless the rule only delegated to
another named rule. Extra combinators are arguments, for calling a
ParameterizedRule | parameterized rule.
```ts
rule<R, RA, P>(ruleName: R, args: GrammarCombinator<RA, P>[]): GrammarCombinator<NoInfer<R | RA>, NoInfer<P>>
```
**Parameters:**
- `ruleName: R`
- `args: GrammarCombinator<RA, P>[]`
**Returns:** `GrammarCombinator<NoInfer<R | RA>, NoInfer<P>>`

### `param`
Evaluates the argument combinator bound to the parameter of the enclosing
ParameterizedRule | parameterized rule, in the scope where that
argument was written. If the parameter is unbound and a `defaultValue` is
given, the default is evaluated instead, in the scope in effect at this
reference; with no default, an unbound parameter is an error.
```ts
param<P>(parameterName: P): GrammarCombinator<never, NoInfer<P>>
```
**Parameters:**
- `parameterName: P`
**Returns:** `GrammarCombinator<never, NoInfer<P>>`
**Overloads:**
```ts
param<R, P>(parameterName: string, defaultValue: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```

### `ambient`
Evaluates the combinator bound to the dynamic parameter by the nearest
enclosing bind. Dynamic parameters are ambient context: any rule
parsed within the bind's extent can read them without receiving them as
arguments. If it is unbound and a `defaultValue` is given, the default is
evaluated instead, in the scope in effect at this reference; with no default,
an unbound dynamic parameter is an error.
```ts
ambient(varName: string): GrammarCombinator<never, never>
```
**Parameters:**
- `varName: string`
**Returns:** `GrammarCombinator<never, never>`
**Overloads:**
```ts
ambient<R, P>(varName: string, defaultValue: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```

### `bind`
Parses `body` with the dynamic parameter bound to `value` for the body's
dynamic extent (including any rules it calls, however deep). Inside `value`,
ambient | `ambient(p)` still refers to the binding this one shadows,
so a new value can extend the old one.
```ts
bind<R, P>(varName: string, extend: boolean, value: GrammarCombinator<R, P>, body: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `varName: string`
- `extend: boolean`
- `value: GrammarCombinator<R, P>`
- `body: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `seq`
Matches all of `nodes` in order; the result is a flat node holding every
child's result.
```ts
seq<R, P>(nodes: GrammarCombinator<R, P>[]): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `nodes: GrammarCombinator<R, P>[]`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `ssep`
Like seq, but the separator is attempted between the items; separator
results are marked CSTNode.ignored | ignored.
```ts
ssep<R, P>(separator: GrammarCombinator<R, P>, nodes: GrammarCombinator<R, P>[]): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `separator: GrammarCombinator<R, P>`
- `nodes: GrammarCombinator<R, P>[]`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `alt`
Tries every alternative and returns the first alternative that cut
(whether or not it succeeded) or if none cut, the longest succeeding match
(the first, on ties).
```ts
alt<R, P>(options: GrammarCombinator<R, P>[]): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `options: GrammarCombinator<R, P>[]`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `no`
Always fails, but not a hard failure.
```ts
no(): GrammarCombinator<never, never>
```
**Returns:** `GrammarCombinator<never, never>`

### `altFirst`
Ordered choice: returns the first succeeding alternative, without trying
later ones (a later alternative is tried only if every earlier one fails
without cutting).
```ts
altFirst<R, P>(options: GrammarCombinator<R, P>[]): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `options: GrammarCombinator<R, P>[]`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `opt`
Matches `node` if it succeeds, otherwise succeeds empty -- unless `node`
failed after a cut, in which case the failure propagates.
```ts
opt<R, P>(node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `rep`
Repeats `node` greedily until it fails ordinarily; `required` = true requires
at least one match, false allows zero.
```ts
rep<R, P>(required: boolean, node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `required: boolean`
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `joined`
Matches `node` separated by `joiner` (`node`, `node` `joiner` `node`, ...),
keeping elements and separators in one flat result.
```ts
joined<R, P>(joiner: GrammarCombinator<R, P>, bodyNode: GrammarCombinator<R, P>, requireTwo: boolean, allowTrailingJoiner: boolean): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `joiner: GrammarCombinator<R, P>`
- `bodyNode: GrammarCombinator<R, P>`
- `requireTwo: boolean` — Requires at least two `node` elements (and one `joiner` in
  between) if true.
- `allowTrailingJoiner: boolean` — Permits a joiner at the end (e.g. a trailing
  comma).
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `if_`
Evaluates `condition` as a positive lookahead (consuming no input);
matches `ifTrue` if it succeeds, `ifFalse` otherwise.
```ts
if_<R, P>(condition: GrammarCombinator<R, P>, ifTrue: GrammarCombinator<R, P>, ifFalse: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `condition: GrammarCombinator<R, P>`
- `ifTrue: GrammarCombinator<R, P>`
- `ifFalse: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `tag`
Parses `node` and tags the result with `tag` (the visual kind used for syntax
highlighting).
```ts
tag<R, P>(tag: string, node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `tag: string`
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `cut`
Once matched, a later failure no longer falls back to sibling alternatives;
`depth` is how many enclosing choice levels the commitment spans. Produces an
empty CSTNode.ignored | ignored node.
```ts
cut(depth?: number): GrammarCombinator<never, never>
```
**Parameters:**
- `depth: number` (optional)
**Returns:** `GrammarCombinator<never, never>`

### `lookahead`
Asserts that `node` matches (`positive` = true) or does not match (`positive`
= false) at the current position, consuming no input.
```ts
lookahead<R, P>(positive: boolean, node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `positive: boolean`
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `nonempty`
Parses `node` and fails if it matched the empty string.
```ts
nonempty<R, P>(node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `sameline`
Parses `node` and fails if the matched span contains a newline.
```ts
sameline<R, P>(node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `nothing`
Always matches, consuming no input.
```ts
nothing(): GrammarCombinator<never, never>
```
**Returns:** `GrammarCombinator<never, never>`

### `yes`
Always matches, consuming no input.
```ts
yes(): GrammarCombinator<never, never>
```
**Returns:** `GrammarCombinator<never, never>`

### `try_`
Parses `node` speculatively: if it fails, any cut inside it is hidden,
so the failure looks ordinary and enclosing alternatives can still fall
back.
```ts
try_<R, P>(node: GrammarCombinator<R, P>): GrammarCombinator<NoInfer<R>, NoInfer<P>>
```
**Parameters:**
- `node: GrammarCombinator<R, P>`
**Returns:** `GrammarCombinator<NoInfer<R>, NoInfer<P>>`

### `die`
Always fails, with `message` naming what was expected. The failure carries an
infinite cut, so no alternative or recovery is attempted past it.
```ts
die(message: string): GrammarCombinator<never, never>
```
**Parameters:**
- `message: string`
**Returns:** `GrammarCombinator<never, never>`
