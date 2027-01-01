# Configuration

## MetagrammarOptions

Options for metagrammarCSTToCombinator and parseCombinator.

### Properties

#### stringValue

Value of a host string node, when the host's string rule produces
something the default decoder cannot handle (e.g. Backolon rich strings
with interpolation, which must be evaluated). Return undefined to fall
through to the default decoder.

**Type:** `(node: Node) => string | undefined`

## ParseOptions

Bounds on the work one parse may do, so that a pathological input (or a
pathological grammar) fails with a PathologicalError instead of eating
all your RAM.

### Properties

#### maxSteps

Maximum combinator invocations (every memoizing entry-point call, hits
included, so error-recovery probes count too; memo entries are therefore
bounded by this as well), plus work charged outside the entry point
(resolving combinator trees for memo keys). Pass `Infinity` to disable.

**Type:** `number`

#### maxDepth

Maximum nesting depth of combinator invocation. Deeply nested input
recurses onto the Javascript call stack, so this also keeps the parse
from dying with a host stack-overflow error (which is reported as a
budget error too, if the host stack runs out first). Pass `Infinity` to
be limited only by the Javascript engine's call stack size.

**Type:** `number`