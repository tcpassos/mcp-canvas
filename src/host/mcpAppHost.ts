import type { Size } from "../core/geometry.js";
import type { DisplayMode, Host, HostInfo, ToolResult } from "./host.js";
import { readLook, type Look } from "./look.js";
import { RpcChannel } from "./rpc.js";

/** The MCP Apps protocol version this page speaks. */
export const PROTOCOL_VERSION = "2026-01-26";

const MODES: readonly DisplayMode[] = ["inline", "fullscreen", "pip"];

function asMode(value: unknown): DisplayMode | undefined {
  return MODES.find((mode) => mode === value);
}

/**
 * A chat program that shows the page as an MCP App. The messages are the ones of the
 * MCP Apps specification; they are written out here, in a few lines, rather than taken
 * from the SDK, whose bundle is forty times the size of this page.
 */
export class McpAppHost implements Host {
  private readonly rpc: RpcChannel;
  private resources = false;

  constructor(
    private readonly app: { name: string; version: string },
    peer: Window = window.parent,
    listenOn: Window = window,
  ) {
    this.rpc = new RpcChannel(peer, listenOn);
  }

  async connect(): Promise<HostInfo> {
    const result = (await this.rpc.request("ui/initialize", {
      protocolVersion: PROTOCOL_VERSION,
      appInfo: this.app,
      appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    })) as {
      hostContext?: { displayMode?: unknown; availableDisplayModes?: unknown };
      hostCapabilities?: { serverResources?: unknown };
    } | undefined;
    this.resources = result?.hostCapabilities?.serverResources !== undefined;
    const context = result?.hostContext ?? {};
    const available = Array.isArray(context.availableDisplayModes)
      ? context.availableDisplayModes.flatMap((mode) => asMode(mode) ?? [])
      : [];
    this.rpc.notify("ui/notifications/initialized");
    return {
      displayMode: asMode(context.displayMode) ?? "inline",
      availableDisplayModes: available,
      look: readLook(context),
    };
  }

  onToolResult(listener: (result: ToolResult) => void): void {
    this.rpc.on("ui/notifications/tool-result", (params) => listener(params as ToolResult));
  }

  onDisplayMode(listener: (mode: DisplayMode) => void): void {
    this.rpc.on("ui/notifications/host-context-changed", (params) => {
      const mode = asMode(params["displayMode"]);
      if (mode) listener(mode);
    });
  }

  onLook(listener: (change: Look) => void): void {
    this.rpc.on("ui/notifications/host-context-changed", (params) => {
      const change = readLook(params);
      if (change.theme || change.variables) listener(change);
    });
  }

  async callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<ToolResult> {
    return (await this.rpc.request("tools/call", { name, arguments: args })) as ToolResult;
  }

  async readResource(uri: string): Promise<string | undefined> {
    if (!this.resources) return undefined;
    const answer = (await this.rpc.request("resources/read", { uri })) as { contents?: unknown } | undefined;
    const first: unknown = Array.isArray(answer?.contents) ? answer.contents[0] : undefined;
    const text = typeof first === "object" && first !== null ? (first as { text?: unknown }).text : undefined;
    return typeof text === "string" ? text : undefined;
  }

  async requestDisplayMode(mode: DisplayMode): Promise<DisplayMode> {
    const answer = (await this.rpc.request("ui/request-display-mode", { mode })) as { mode?: unknown };
    return asMode(answer?.mode) ?? "inline";
  }

  notifySize(size: Size): void {
    this.rpc.notify("ui/notifications/size-changed", { width: size.width, height: size.height });
  }
}
