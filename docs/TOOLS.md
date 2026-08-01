# Tool reference

19 tools. None of them count against Figma's REST or Dev Mode quotas.

Conventions used throughout:

- **All coordinates are page-absolute.** What a read tool reports is what a write tool accepts.
- **`x`/`y` are optional everywhere.** Omit them and content is auto-placed in free space to the right of existing content; successive calls do not collide.
- **Colours** are a palette name (`yellow`, `orange`, `red`, `pink`, `violet`, `blue`, `teal`, `green`, `gray`, `white`, `black`) or a hex string (`#FFD966`, `#f00`). Anything else fails schema validation before reaching Figma.
- **`parentId`** takes a section id, or `"PAGE"` for the page root.

---

## Reading

### `get_board_info`

No parameters. Call it first.

```jsonc
{
  "fileName": "Product planning",
  "editorType": "figjam",
  "pageId": "0:1",
  "pageName": "Q3",
  "pluginVersion": "0.1.0",
  "nodeCount": 42,
  "nodeCountsByType": { "STICKY": 30, "CONNECTOR": 8, "SECTION": 4 },
  "contentBounds": { "x": -200, "y": 0, "width": 2400, "height": 1400 },
  "viewport": { "x": 600, "y": 400, "zoom": 0.45 },
  "selection": ["12:34"]
}
```

`contentBounds` is where everything currently lives — useful for deciding where to put new content. `viewport` is where the user is looking.

### `list_nodes`

| Parameter  | Type       | Default | Notes                                             |
| ---------- | ---------- | ------- | ------------------------------------------------- |
| `parentId` | string     | page    | Container to list.                                |
| `depth`    | 0–5        | `1`     | Levels of children to include.                    |
| `types`    | string[]   | all     | e.g. `["STICKY", "SHAPE_WITH_TEXT"]`.             |
| `limit`    | 1–1000     | `200`   | Cap on returned nodes.                            |

Returns `{ nodes, total, truncated }`.

### `get_node`

| Parameter | Type     | Default | Notes                          |
| --------- | -------- | ------- | ------------------------------ |
| `nodeIds` | string[] | —       | 1–200 ids.                     |
| `depth`   | 0–5      | `0`     | Levels of children per node.   |

Returns `{ nodes, missing }`. Ids that no longer exist come back in `missing` rather than failing the call.

### `get_selection`

No parameters. Returns what the user has selected — use it whenever they say "this" or "these".

### `find_nodes`

| Parameter | Type     | Default | Notes                                     |
| --------- | -------- | ------- | ----------------------------------------- |
| `query`   | string   | —       | Case-insensitive substring of text or name. |
| `types`   | string[] | all     | Restrict by node type.                    |
| `limit`   | 1–500    | `100`   |                                           |

Cheaper than listing a large board.

### `export_image`

| Parameter      | Type     | Default | Notes                                             |
| -------------- | -------- | ------- | ------------------------------------------------- |
| `nodeIds`      | string[] | page    | Omit to render the whole page.                    |
| `scale`        | 0.1–4    | `1`     | Render scale.                                     |
| `maxDimension` | 64–4096  | `2048`  | Longest edge in px; `scale` is reduced to fit.    |

Returns a caption plus one PNG per requested node. **Use this to check your own work** — layout problems are obvious in a render and invisible in JSON.

---

## Creating

Every `create_*` tool takes an `items` array so a whole cluster is built in one round trip. All return `{ created: [...] }` with real node ids.

### `create_stickies`

| Field      | Type    | Default    |
| ---------- | ------- | ---------- |
| `text`     | string  | —          |
| `color`    | colour  | `yellow`   |
| `wide`     | boolean | `false`    |
| `parentId` | string  | page       |
| `x`, `y`   | number  | auto       |

Stickies are the native FigJam unit. Prefer them over text nodes for anything a human will drag around. Max 200 per call.

### `create_shapes`

| Field       | Type   | Default             |
| ----------- | ------ | ------------------- |
| `text`      | string | `""`                |
| `shapeType` | enum   | `ROUNDED_RECTANGLE` |
| `color`     | colour | Figma default       |
| `width`     | number | `200`               |
| `height`    | number | `120`               |
| `parentId`  | string | page                |
| `x`, `y`    | number | auto                |

`shapeType` accepts: `SQUARE`, `ELLIPSE`, `ROUNDED_RECTANGLE`, `DIAMOND`, `TRIANGLE_UP`, `TRIANGLE_DOWN`, `PARALLELOGRAM_RIGHT`, `PARALLELOGRAM_LEFT`, `TRAPEZOID`, `PREDEFINED_PROCESS`, `SHIELD`, `DOCUMENT_SINGLE`, `DOCUMENT_MULTIPLE`, `MANUAL_INPUT`, `HEXAGON`, `CHEVRON`, `PENTAGON`, `OCTAGON`, `STAR`, `PLUS`, `ARROW_LEFT`, `ARROW_RIGHT`, `SUMMING_JUNCTION`, `OR`, `SPEECH_BUBBLE`, `INTERNAL_STORAGE`, `ENG_DATABASE`, `ENG_QUEUE`, `ENG_FILE`, `ENG_FOLDER`.

For a multi-node diagram use `create_diagram` instead — it handles layout and connectors.

### `create_texts`

| Field      | Type   | Default | Notes                                    |
| ---------- | ------ | ------- | ---------------------------------------- |
| `text`     | string | —       |                                          |
| `fontSize` | 4–400  | `24`    |                                          |
| `color`    | colour | black   |                                          |
| `width`    | number | auto    | Fixed width; text wraps and grows down.  |
| `parentId` | string | page    |                                          |
| `x`, `y`   | number | auto    |                                          |

### `create_sections`

| Field    | Type   | Default   |
| -------- | ------ | --------- |
| `name`   | string | —         |
| `width`  | number | `600`     |
| `height` | number | `600`     |
| `color`  | colour | default   |
| `x`, `y` | number | auto      |

Pass the returned section id as `parentId` on other create calls to nest content inside.

### `create_tables`

| Field      | Type       | Notes                                                |
| ---------- | ---------- | ---------------------------------------------------- |
| `cells`    | string[][] | Row-major. Ragged rows are fine; gaps stay empty.    |
| `parentId` | string     |                                                      |
| `x`, `y`   | number     |                                                      |

The first row reads as a header. Max 20 tables per call.

### `create_code_blocks`

| Field      | Type   | Default      |
| ---------- | ------ | ------------ |
| `code`     | string | —            |
| `language` | enum   | `PLAINTEXT`  |
| `parentId` | string | page         |
| `x`, `y`   | number | auto         |

`language`: `TYPESCRIPT`, `JAVASCRIPT`, `PYTHON`, `GO`, `RUST`, `SQL`, `HTML`, `CSS`, `JSON`, `GRAPHQL`, `BASH`, `CPP`, `RUBY`, `SWIFT`, `KOTLIN`, `PLAINTEXT`.

### `create_connectors`

| Field      | Type   | Default       | Notes                                 |
| ---------- | ------ | ------------- | ------------------------------------- |
| `from`     | id     | —             | Must already exist.                   |
| `to`       | id     | —             | Must already exist.                   |
| `label`    | string | none          | Text on the connector.                |
| `lineType` | enum   | `ELBOWED`     | `ELBOWED` or `STRAIGHT`.              |
| `startCap` | enum   | `NONE`        |                                       |
| `endCap`   | enum   | `ARROW_LINES` |                                       |
| `color`    | colour | default       | Stroke colour.                        |

Caps: `NONE`, `ARROW_LINES`, `ARROW_EQUILATERAL`, `TRIANGLE_FILLED`, `DIAMOND_FILLED`, `CIRCLE_FILLED`.

Returns `{ created, failed }`; endpoints that do not resolve land in `failed` instead of aborting the batch.

---

## `create_demo_board`

| Parameter | Type | Default   | Notes                                              |
| --------- | ---- | --------- | -------------------------------------------------- |
| `mode`    | enum | `build`   | `build` creates the board, `clean` removes it again. |

Builds a complete architecture review board — six panels, about 200 nodes — in
one call. Use it to show what the server can do, or to check that a fresh
install works end to end.

Everything it creates is tagged, so `clean` removes the demo and nothing else.

---

## `create_diagram`

The one to reach for. Builds a laid-out, connected diagram in a single call.

| Parameter     | Type   | Default   | Notes                                                     |
| ------------- | ------ | --------- | --------------------------------------------------------- |
| `nodes`       | array  | —         | 1–200 nodes, each with a unique `key`.                    |
| `edges`       | array  | `[]`      | Directed, referencing node keys.                          |
| `style`       | enum   | `shapes`  | `shapes` for diagrams, `stickies` for brainstorms.        |
| `direction`   | enum   | `right`   | `right`, `down`, `left`, `up`.                            |
| `gapMain`     | number | `140`     | Spacing between layers.                                   |
| `gapCross`    | number | `48`      | Spacing between siblings.                                 |
| `x`, `y`      | number | auto      | Top-left of the whole diagram.                            |
| `sectionName` | string | none      | Wraps the diagram in a named section.                     |

Node fields: `key` (required), `text`, `shapeType`, `color`, `width`, `height`.
Edge fields: `from`, `to` (both node keys), `label`, `lineType`, `endCap`, `color`.

```jsonc
{
  "nodes": [
    { "key": "in",    "text": "Request",  "shapeType": "ELLIPSE" },
    { "key": "auth",  "text": "Auth",     "color": "blue" },
    { "key": "db",    "text": "Database", "shapeType": "ENG_DATABASE" },
    { "key": "out",   "text": "Response", "shapeType": "ELLIPSE" }
  ],
  "edges": [
    { "from": "in",   "to": "auth" },
    { "from": "auth", "to": "db",  "label": "query" },
    { "from": "db",   "to": "out" },
    { "from": "auth", "to": "out", "label": "401", "color": "red" }
  ],
  "sectionName": "Request path"
}
```

**Layout.** Nodes are layered by longest path: a node sits one layer after its deepest predecessor, roots start at layer 0, and each layer is centred across the perpendicular axis. Cycles are tolerated — relaxation is capped, so a back-edge just points at an earlier layer. The algorithm lives in `src/layout.ts` and is unit tested.

**Errors.** Duplicate keys fail the call before anything is created. Edges naming an unknown key are dropped and reported in `skippedEdges`.

Returns `{ created, connectors, sectionId?, origin, layoutBounds, skippedEdges }`.

---

## Editing

### `update_nodes`

Per item: `nodeId` plus any of `text`, `color`, `name`, `locked`. Only the fields you pass are touched.

Returns `{ updated, missing }`. Setting `text` on a node that carries none is an error, not a silent no-op.

### `arrange_nodes`

Per item: `nodeId` plus any of `x`, `y`, `width`, `height`, `parentId`.

Reparenting preserves the node's absolute position. Pass `"PAGE"` as `parentId` to lift a node out of a section.

### `delete_nodes`

`nodeIds`: 1–500 ids. Returns `{ deleted, missing }`.

Irreversible from the agent's side, and flagged `destructiveHint` in the tool schema so clients can prompt first. Confirm with the user before deleting anything you did not create.

### `focus_view`

| Parameter | Type     | Default   | Notes                              |
| --------- | -------- | --------- | ---------------------------------- |
| `nodeIds` | string[] | whole page | Nodes to scroll into view.        |
| `select`  | boolean  | `false`   | Also set the user's selection.     |

Call it after building something. The user is looking at Figma, not at the tool output.
