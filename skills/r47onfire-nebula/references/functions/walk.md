# Functions

## walk

### `walkCombinator`
```ts
walkCombinator<T, E, R, P>(g: GrammarCombinator<R, P>, env: E, walker: CombinatorWalker<T, E, R, P>): T
```
**Parameters:**
- `g: GrammarCombinator<R, P>`
- `env: E`
- `walker: CombinatorWalker<T, E, R, P>`
**Returns:** `T`

### `hashCombinator`
A hash of a combinator tree, driven by the `hashFields` of each operation's
definition: like trees hash alike. Since there is no resolver, this is a
purely structural hash and is cached, so hashing a tree costs one walk,
ever.
```ts
hashCombinator(g: GrammarCombinator<any, any>): number
```
**Parameters:**
- `g: GrammarCombinator<any, any>`
**Returns:** `number`

### `serializeResolved`
The canonical serialization of a combinator tree with its parameter
references resolved: `param` nodes contribute the serialization of the
argument they name (resolved in the lexical scope), `ambient` nodes the
serialization of the dynamic binding they name (resolved in the dynamic scope
captured by that binding, so a binding's value never depends on itself), and
`bind` nodes serialize their body under the dynamic scope the bind creates.
Nothing is cached, since the result depends on the scopes, not just the
tree.

The serialization exactly encodes the fields that feed the combinator hash
(see `hashFields` on the operation definitions), in definition order, so it
can (in theory) be unparsed back into the resolved tree it came from.
Currently, the format is undocumented and there is no parsing function, but
there is also really no need to be parsing it.
```ts
serializeResolved<R, P>(g: GrammarCombinator<R, P>, locals: Locals<P>, dynamics: Dynamics, path: string): string
```
**Parameters:**
- `g: GrammarCombinator<R, P>`
- `locals: Locals<P>`
- `dynamics: Dynamics`
- `path: string`
**Returns:** `string`
**Throws:** If the grammar is invalid (there is a lexical or ambient parameter
  that isn't bound and has no default)

### `internResolvedId`
The interned id of a combinator tree with its parameter references resolved,
as in serializeResolved, plus how many tree nodes the walk visited (so
the caller can charge the work to a parse budget: an extending `bind` chain
makes each walk linear in the chain, and that work must not be free). Memo
keys should use this id, never the serialization: embedding the serialization
in a dynamics key re-escapes it at every nesting level and copies it into
every memo entry, which is how a few kilobytes of nested `let`s once ate
gigabytes.
```ts
internResolvedId<R, P>(g: GrammarCombinator<R, P>, locals: Locals<P>, dynamics: Dynamics, path: string): { id: number; visited: number }
```
**Parameters:**
- `g: GrammarCombinator<R, P>`
- `locals: Locals<P>`
- `dynamics: Dynamics`
- `path: string`
**Returns:** `{ id: number; visited: number }`

### `namedChildren`
The children `node` would have if it were condensed (see condenseCST),
computed from the raw tree without condensing it: ignored children are
dropped, unnamed containers dissolve into their own such children, and named
nodes, text leaves, and error nodes are kept as they are -- the original
nodes, not condensed rebuilds.

Nodes are immutable, so the result is cached per node in a WeakMap and the
same array is returned on every call; do not mutate it.
```ts
namedChildren<T>(node: CSTNode<T>): readonly CSTNode<T>[]
```
**Parameters:**
- `node: CSTNode<T>`
**Returns:** `readonly CSTNode<T>[]`

### `hashNode`
A structural hash of a CST. Ignores CSTNode.span|span and
CSTNode.value|value since the span can differ if the same text is
parsed twice in two different places, and the value is a mutable memoization
helper.

The result is cached, so hashing a tree costs one walk, ever. Structural
edits do not happen in place -- a traversal rebuilds the nodes above an edit,
and rebuilt nodes start with no cached hash.
```ts
hashNode<T>(node: CSTNode<T>): number
```
**Parameters:**
- `node: CSTNode<T>`
**Returns:** `number`

### `traverseCST`
Walk a CST the way @babel/traverse walks a Babel AST: every node -- named,
unnamed, ignored, and leaves alike -- is visited pre-order, and the visitor
steers the walk through the CSTPath it is handed (skip a subtree, stop
the walk, replace or remove nodes).

The walk is non-mutating. It returns the tree with every replacement applied:
a subtree nothing replaced in is returned as the very same objects, while a
node with a changed descendant is rebuilt -- same span, type, and flags, new
children, and neither `value` nor a cached hash carried over, since both may
have depended on the old children. Replacements made before a
CSTPath.stop still apply; the rest of the tree is returned as it
was.
```ts
traverseCST<T>(root: CSTNode<T>, visitor: CSTVisitor<T>): CSTNode<T>
```
**Parameters:**
- `root: CSTNode<T>`
- `visitor: CSTVisitor<T>`
**Returns:** `CSTNode<T>`
