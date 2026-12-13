import { API_BASE_URL } from './apiBase';

export interface RealtimeEvent {
  event_id?: string;
  type: string;
  message?: string;
  timestamp?: string;
  booking_id?: number;
  status?: string;
  old_status?: string | null;
  listing_id?: number;
  review_id?: number;
  message_id?: number;
  sender_id?: number;
  notification_id?: number;
  notification_type?: string;
  target_tab?: string;
  provider_profile_id?: number;
  provider_profile_type?: 'vendor' | 'venue_owner';
  verification_status?: 'PENDING' | 'APPROVED' | 'REJECTED';
  is_verified?: boolean;
  customer_event_id?: number;
  task_id?: number;
  [key: string]: unknown;
}

type RealtimeListener = (event: RealtimeEvent) => void;
type TicketProvider = () => Promise<string>;

class RealtimeClient {
  private socket: WebSocket | null = null;
  private userId: number | null = null;
  private stopped = true;
  private reconnectDelay = 1000;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private ticketProvider: TicketProvider | null = null;
  private generation = 0;
  private openingGeneration: number | null = null;
  private hasConnected = false;
  private readonly listeners = new Set<RealtimeListener>();
  private readonly seenEventIds = new Set<string>();
  private readonly eventIdOrder: string[] = [];

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  connect(userId: number, ticketProvider: TicketProvider): void {
    if (this.userId === userId && !this.stopped) {
      return;
    }

    this.disconnect();
    this.userId = userId;
    this.ticketProvider = ticketProvider;
    this.stopped = false;
    this.hasConnected = false;
    this.reconnectDelay = 1000;
    this.generation += 1;
    void this.openSocket(this.generation);
  }

  disconnect(userId?: number): void {
    if (userId !== undefined && this.userId !== userId) {
      return;
    }

    this.stopped = true;
    this.generation += 1;
    this.hasConnected = false;
    this.userId = null;
    this.ticketProvider = null;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  subscribe(listener: RealtimeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private openSocket = async (generation: number): Promise<void> => {
    if (
      this.stopped ||
      generation !== this.generation ||
      this.openingGeneration === generation ||
      !this.userId ||
      !this.ticketProvider
    ) {
      return;
    }

    const userId = this.userId;
    this.openingGeneration = generation;
    try {
      const ticket = await this.ticketProvider();
      if (this.stopped || generation !== this.generation || this.userId !== userId) {
        return;
      }

      const socketUrl = new URL('/ws/dashboard/', API_BASE_URL);
      socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      socketUrl.searchParams.set('ticket', ticket);

      const socket = new WebSocket(socketUrl.toString());
      this.socket = socket;
      socket.onopen = () => {
        if (this.socket !== socket || this.stopped || generation !== this.generation) {
          socket.close();
          return;
        }
        this.reconnectDelay = 1000;
        if (this.hasConnected) {
          this.dispatch({
            event_id: `reconnected-${userId}-${Date.now()}`,
            type: 'CONNECTION_RESTORED',
            message: 'Realtime connection restored.',
          });
        } else {
          this.hasConnected = true;
        }
        this.heartbeatTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'PING' }));
          }
        }, 25000);
      };
      socket.onmessage = (message) => this.handleMessage(message.data);
      socket.onerror = () => socket.close();
      socket.onclose = () => {
        if (this.socket !== socket) {
          return;
        }
        this.socket = null;
        this.clearHeartbeat();
        this.scheduleReconnect(generation);
      };
    } catch (error) {
      if (!this.stopped && generation === this.generation) {
        console.error('Realtime connection could not be established:', error);
        this.scheduleReconnect(generation);
      }
    } finally {
      if (this.openingGeneration === generation) {
        this.openingGeneration = null;
      }
    }
  };

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') {
      return;
    }

    let event: RealtimeEvent;
    try {
      event = JSON.parse(raw) as RealtimeEvent;
    } catch (error) {
      console.error('Realtime server sent an invalid event:', error);
      return;
    }

    if (!event || typeof event.type !== 'string' || event.type === 'PONG') {
      return;
    }
    if (event.event_id) {
      if (this.seenEventIds.has(event.event_id)) {
        return;
      }
      this.seenEventIds.add(event.event_id);
      this.eventIdOrder.push(event.event_id);
      if (this.eventIdOrder.length > 500) {
        const oldestEventId = this.eventIdOrder.shift();
        if (oldestEventId) {
          this.seenEventIds.delete(oldestEventId);
        }
      }
    }

    this.dispatch(event);
  }

  private dispatch(event: RealtimeEvent): void {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (error) {
        console.error('Realtime event listener failed:', error);
      }
    });
  }

  private scheduleReconnect(generation: number): void {
    if (this.stopped || generation !== this.generation || this.reconnectTimer !== null) {
      return;
    }

    if (!navigator.onLine) {
      return;
    }

    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket(generation);
    }, delay);
  }

  private handleOnline = (): void => {
    if (!this.stopped && !this.socket) {
      this.scheduleReconnect(this.generation);
    }
  };

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'visible' && !this.stopped && !this.socket) {
      this.scheduleReconnect(this.generation);
    }
  };

  private clearHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeat();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export const realtimeClient = new RealtimeClient();
