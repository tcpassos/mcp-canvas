import { McpAppHost } from "./host/mcpAppHost.js";
import { findDom } from "./ui/dom.js";
import { Editor } from "./ui/editor.js";

declare const __VERSION__: string;

void new Editor(new McpAppHost({ name: "mcp-canvas", version: __VERSION__ }), findDom()).start();
