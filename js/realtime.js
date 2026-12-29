/**
 * AulaViva — Real-Time Transport Engine
 * Connects Teacher and Students across devices via MQTT over Secure WebSockets (WSS)
 * with automatic multi-broker failover + BroadcastChannel local mirror for instant same-browser tests.
 */

export const BROKERS = [
  { name: 'HiveMQ Cloud', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { name: 'EMQX Cloud', url: 'wss://broker.emqx.io:8084/mqtt' }
];

const TOPIC_PREFIX = 'aulaviva/v1';

export function generatePin() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function formatPin(pin) {
  const clean = String(pin || '').replace(/\D/g, '').slice(0, 6);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)} ${clean.slice(3)}`;
}

class RoomTransport {
  constructor({ pin, role, preferredBroker = 0, onMessage, onStatus }) {
    this.pin = String(pin).replace(/\D/g, '');
    this.role = role; // 'host' | 'student'
    this.brokerIndex = preferredBroker >= 0 && preferredBroker < BROKERS.length ? preferredBroker : 0;
    this.onMessage = onMessage;
    this.onStatus = onStatus;

    this.client = null;
    this.bc = null;
    this.closed = false;
    this.connected = false;
    this.seenIds = new Set();
    this.seenQueue = [];
    this.senderId = `${role}_${Math.random().toString(36).slice(2, 9)}`;

    this._initBroadcastChannel();
    this._connectBroker(this.brokerIndex);
  }

  _topicHost() {
    return `${TOPIC_PREFIX}/${this.pin}/host`;
  }

  _topicStudent() {
    return `${TOPIC_PREFIX}/${this.pin}/student`;
  }

  _initBroadcastChannel() {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      this.bc = new BroadcastChannel(`aulaviva_room_${this.pin}`);
      this.bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg._sender === this.senderId) return;
        const expectedChannel = this.role === 'host' ? 'student' : 'host';
        if (msg._channel !== expectedChannel) return;
        this._deliver(msg);
      };
    } catch {
      this.bc = null;
    }
  }

  _deliver(msg) {
    if (this.closed) return;
    if (msg._mid) {
      if (this.seenIds.has(msg._mid)) return;
      this.seenIds.add(msg._mid);
      this.seenQueue.push(msg._mid);
      if (this.seenQueue.length > 400) {
        const oldest = this.seenQueue.shift();
        this.seenIds.delete(oldest);
      }
    }
    this.onMessage?.(msg);
  }

  _connectBroker(index) {
    if (this.closed) return;
    if (typeof window.mqtt === 'undefined') {
      this.onStatus?.({ state: 'local', label: 'Modo local (mismo navegador)', brokerIndex: index });
      return;
    }

    const broker = BROKERS[index];
    this.brokerIndex = index;
    this.onStatus?.({ state: 'connecting', label: `Conectando (${broker.name})...`, brokerIndex: index });

    if (this.client) {
      try { this.client.end(true); } catch {}
      this.client = null;
    }

    const clientId = `av_${this.role}_${this.pin}_${Math.random().toString(16).slice(2, 8)}`;
    const client = window.mqtt.connect(broker.url, {
      clientId,
      clean: true,
      connectTimeout: 6500,
      reconnectPeriod: 3000,
      keepalive: 30
    });

    this.client = client;
    let settledInitial = false;

    const failoverTimer = setTimeout(() => {
      if (!settledInitial && !this.connected && !this.closed) {
        const nextIndex = (index + 1) % BROKERS.length;
        if (nextIndex !== index) {
          try { client.end(true); } catch {}
          this._connectBroker(nextIndex);
        }
      }
    }, 6000);

    client.on('connect', () => {
      if (this.closed || this.client !== client) return;
      settledInitial = true;
      clearTimeout(failoverTimer);
      this.connected = true;

      const subTopic = this.role === 'host' ? this._topicStudent() : this._topicHost();
      client.subscribe(subTopic, { qos: 0 }, (err) => {
        if (err) {
          console.warn('Error al suscribirse:', err);
        }
      });

      this.onStatus?.({
        state: 'online',
        label: `En línea · ${broker.name}`,
        brokerIndex: index
      });
    });

    client.on('message', (_topic, payload) => {
      if (this.closed || this.client !== client) return;
      try {
        const text = typeof payload === 'string' ? payload : payload.toString('utf8');
        const msg = JSON.parse(text);
        if (!msg || msg._sender === this.senderId) return;
        this._deliver(msg);
      } catch {
        // Ignore malformed packets
      }
    });

    client.on('reconnect', () => {
      if (this.closed || this.client !== client) return;
      this.connected = false;
      this.onStatus?.({ state: 'connecting', label: 'Reconectando...', brokerIndex: index });
    });

    client.on('error', () => {
      // Handled gracefully by failover timer or reconnect
    });

    client.on('offline', () => {
      if (this.closed || this.client !== client) return;
      this.connected = false;
      this.onStatus?.({ state: 'connecting', label: 'Sin señal, reintentando...', brokerIndex: index });
    });
  }

  switchToNextBroker() {
    if (this.closed) return;
    const nextIndex = (this.brokerIndex + 1) % BROKERS.length;
    this.connected = false;
    this._connectBroker(nextIndex);
  }

  getBrokerIndex() {
    return this.brokerIndex;
  }

  send(payload) {
    if (this.closed) return;
    const envelope = {
      ...payload,
      _mid: `${this.senderId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      _sender: this.senderId,
      _channel: this.role,
      _ts: Date.now()
    };

    // Always mirror to BroadcastChannel for zero-latency local multi-tab testing
    if (this.bc) {
      try { this.bc.postMessage(envelope); } catch {}
    }

    // Publish over MQTT WSS for cross-device classroom sync
    if (this.client && this.connected) {
      const pubTopic = this.role === 'host' ? this._topicHost() : this._topicStudent();
      try {
        this.client.publish(pubTopic, JSON.stringify(envelope), { qos: 0 });
      } catch (err) {
        console.warn('Error al publicar mensaje:', err);
      }
    }
  }

  close() {
    this.closed = true;
    this.connected = false;
    if (this.bc) {
      try { this.bc.close(); } catch {}
      this.bc = null;
    }
    if (this.client) {
      try { this.client.end(true); } catch {}
      this.client = null;
    }
  }
}

export function createHostTransport(pin, onMessage, onStatus) {
  return new RoomTransport({ pin, role: 'host', preferredBroker: 0, onMessage, onStatus });
}

export function createStudentTransport(pin, preferredBroker, onMessage, onStatus) {
  return new RoomTransport({ pin, role: 'student', preferredBroker, onMessage, onStatus });
}
