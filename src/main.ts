import { McpAppHost } from "./host/mcpAppHost";
import { findDom } from "./ui/dom";
import { Editor } from "./ui/editor";

declare const __VERSION__: string;

void new Editor(new McpAppHost({ name: "mcp-canvas", version: __VERSION__ }), findDom()).start();
