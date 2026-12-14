# Functions

## compile

### `condenseCST`
Condense a CST as much as possible, preserving metadata spans:

- ignored children are removed
- A named node whose only child is considered ignored is itself considered
  ignored (recursively)
- Unnamed container nodes are merged into their parent
- Named nodes, text leaves, and error nodes stay as they are

The root is always a named node since a parse always starts at a named rule.
```ts
condenseCST<R>(cst: CSTNode<R>): CSTNode<R>
```
**Parameters:**
- `cst: CSTNode<R>`
**Returns:** `CSTNode<R>`

### `syncCompile`
```ts
syncCompile<T, R>(node: CSTNode<R>, tab: CompilerTable<R, (items: any, table: Record<string, any> | undefined, node: CSTNode<R>) => CompileBuilder<T, R>>, wrap: (compiled: any, node: CSTNode<R>) => any, handleError: (message: any) => any): any
```
**Parameters:**
- `node: CSTNode<R>`
- `tab: CompilerTable<R, (items: any, table: Record<string, any> | undefined, node: CSTNode<R>) => CompileBuilder<T, R>>`
- `wrap: (compiled: any, node: CSTNode<R>) => any`
- `handleError: (message: any) => any`
**Returns:** `any`

### `assignPath`
Set `obj` into `val` at the location named by `path`, possibly mutating `val`
in place, and return the new `val`.

Every element of `path` but the last indexes into an existing value; the last
names the property that is assigned. Nothing is created along the way, so the
intermediate containers must already exist. An empty path assigns nothing and
simply returns `obj` in place of the whole value.

This is the write half of CompileBuilder.tbc: each entry pairs a child
node with the path its compiled value belongs at in the handler's template.
```ts
assignPath<T, P>(val: T, obj: PathValue<T, P>, path: P & ValidPath<T, P>): T
```
**Parameters:**
- `val: T`
- `obj: PathValue<T, P>`
- `path: P & ValidPath<T, P>`
**Returns:** `T`
