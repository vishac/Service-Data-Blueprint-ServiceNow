import { WsMessage } from '../types/csdm';
import { getAuthToken } from './enterpriseApi';

type MessageHandler = (data: any) => void;

class WebSocketClient {
  private ws: WebSocket | null = null;
  private listeners: Map<string, Set<MessageHandler>> = new Map();
  private reconnectTimeout: any = null;
  private isConnected = false;
  private statusListeners: Set<(connected: boolean) => void> = new Set();

  public connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getAuthToken();
    // The server rejects WebSocket connections without a valid session token.
    if (!token) return;
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    try {
      // Token goes in Sec-WebSocket-Protocol, not the URL (URLs end up in access logs)
      this.ws = new WebSocket(wsUrl, ['csdm.v1', `auth.${token}`]);

      this.ws.onopen = () => {
        this.isConnected = true;
        this.notifyStatus(true);
      };

      this.ws.onmessage = (event) => {
        try {
          const parsed: WsMessage = JSON.parse(event.data);
          this.emit(parsed.type, parsed.payload);
        } catch (err) {
          console.error('Error parsing WebSocket message:', err);
        }
      };

      this.ws.onclose = () => {
        this.isConnected = false;
        this.notifyStatus(false);
        this.scheduleReconnect();
      };

      this.ws.onerror = () => {
        this.ws?.close();
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout) return;
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, 2500);
  }

  public subscribe(eventType: string, handler: MessageHandler) {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set());
    }
    this.listeners.get(eventType)!.add(handler);

    return () => {
      this.listeners.get(eventType)?.delete(handler);
    };
  }

  public onConnectionChange(handler: (connected: boolean) => void) {
    this.statusListeners.add(handler);
    handler(this.isConnected);
    return () => {
      this.statusListeners.delete(handler);
    };
  }

  private notifyStatus(status: boolean) {
    for (const h of this.statusListeners) {
      h(status);
    }
  }

  private emit(eventType: string, payload: any) {
    const handlers = this.listeners.get(eventType);
    if (handlers) {
      handlers.forEach((h) => h(payload));
    }
  }

  public send(type: string, payload: any = {}) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, payload }));
    }
  }

  public disconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export const wsClient = new WebSocketClient();
