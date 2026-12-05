import { Component, OnInit, inject, signal, effect, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SurfaceComponent, BasicCatalog } from '@a2ui/angular';
import { MessageProcessor } from '@a2ui/web_core';

interface MapPoint {
  lat: number;
  lon: number;
  label: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  surfaceId?: string;
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [FormsModule, SurfaceComponent],
  template: `
    <div class="layout">
      <div class="map-container">
        <div class="map-badge">Hamburg Markers: {{ points().length }}</div>
        <div id="map"></div>
      </div>

      <div class="chat-container">
        <div class="chat-header">Hamburg AI Agent (AG-UI + A2UI)</div>

        <div class="chat-messages">
          @for (msg of messages(); track msg.id) {
            <div class="msg" [class.user-msg]="msg.role === 'user'" [class.bot-msg]="msg.role === 'assistant'">
              @if (msg.content) {
                <div>{{ msg.content }}</div>
              }
              @if (msg.surfaceId) {
                <div class="a2ui-wrapper">
                  <a2ui-v09-surface [surfaceId]="msg.surfaceId" />
                </div>
              }
            </div>
          }

          @if (activeTool()) {
            <div class="tool-status">Bifrost MCP executing: {{ activeTool() }}...</div>
          }
        </div>

        <div class="chat-input-area">
          <input
            [(ngModel)]="userInput"
            (keyup.enter)="sendMessage()"
            [disabled]="isStreaming()"
            placeholder="Ask Bifrost to map or analyze Hamburg..."
          />
          <button (click)="sendMessage()" [disabled]="isStreaming()">Send</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .layout { display: flex; height: 100vh; font-family: sans-serif; }
    .map-container { flex: 1; position: relative; }
    #map { width: 100%; height: 100%; }
    .map-badge {
      position: absolute; top: 15px; right: 15px; z-index: 1000;
      padding: 8px 14px; background: #2b2d42; color: white;
      border-radius: 6px; font-size: 0.9rem; box-shadow: 0 2px 6px rgba(0,0,0,0.25);
    }
    .chat-container { width: 380px; display: flex; flex-direction: column; border-left: 1px solid #ddd; }
    .chat-header { padding: 16px; background: #2b2d42; color: white; font-weight: bold; }
    .chat-messages { flex: 1; padding: 15px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
    .msg { padding: 10px 14px; border-radius: 12px; max-width: 90%; line-height: 1.4; white-space: pre-wrap; }
    .user-msg { background: #2b2d42; color: white; align-self: flex-end; }
    .bot-msg { background: #edf2f4; color: #1d1e2c; align-self: flex-start; }
    .a2ui-wrapper { margin-top: 8px; padding-top: 8px; border-top: 1px solid #d8e2dc; }
    .tool-status { font-size: 0.8rem; color: #6c757d; font-style: italic; align-self: flex-start; }
    .chat-input-area { display: flex; padding: 10px; border-top: 1px solid #ddd; }
    input { flex: 1; padding: 10px; border: 1px solid #ccc; border-radius: 6px; }
    button { margin-left: 8px; padding: 10px 16px; background: #2b2d42; color: white; border: none; border-radius: 6px; cursor: pointer; }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
  `]
})
export class App implements OnInit {
  private platformId = inject(PLATFORM_ID);
  readonly a2uiProcessor = new MessageProcessor([new BasicCatalog()], (actionEvent: any) => {
    this.sendMessage(`User triggered UI action: ${JSON.stringify(actionEvent)}`);
  });

  private L: any;
  private map: any;
  private markersLayer: any;
  private threadId = crypto.randomUUID();

  points = signal<MapPoint[]>([]);
  messages = signal<ChatMessage[]>([
    {
      id: 'welcome-msg',
      role: 'assistant',
      content: 'Moin! Connected to Bifrost via AG-UI. Ask me to scatter markers in Hamburg or inspect points.'
    }
  ]);
  activeTool = signal<string | null>(null);
  isStreaming = signal<boolean>(false);
  userInput = '';

  constructor() {
    effect(() => {
      const currentPoints = this.points();
      if (!this.L || !this.markersLayer) return;

      this.markersLayer.clearLayers();
      currentPoints.forEach(pt => {
        this.L.marker([pt.lat, pt.lon])
          .bindPopup(`<b>${pt.label}</b><br>Lat: ${pt.lat}<br>Lon: ${pt.lon}`)
          .addTo(this.markersLayer);
      });

      if (currentPoints.length > 0 && this.map) {
        const bounds = this.L.latLngBounds(currentPoints.map(p => [p.lat, p.lon]));
        this.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
      }
    });
  }

  async ngOnInit(): Promise<void> {
    if (isPlatformBrowser(this.platformId)) {
      this.L = await import('leaflet');
      this.map = this.L.map('map').setView([53.5511, 9.9937], 12);
      this.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(this.map);

      this.markersLayer = this.L.layerGroup().addTo(this.map);
    }
  }

  async sendMessage(overrideText?: string): Promise<void> {
    const text = (overrideText ?? this.userInput).trim();
    if (!text || this.isStreaming()) return;

    this.messages.update(m => [...m, { id: crypto.randomUUID(), role: 'user', content: text }]);
    if (!overrideText) this.userInput = '';
    this.isStreaming.set(true);

    const runAgentInput = {
      threadId: this.threadId,
      runId: crypto.randomUUID(),
      messages: this.messages().map(m => ({ role: m.role, content: m.content })),
      state: { points: this.points() }
    };

    try {
      const response = await fetch('http://localhost:8080/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
        body: JSON.stringify(runAgentInput)
      });

      if (!response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue;
          const event = JSON.parse(frame.slice(6));
          this.handleAgUiEvent(event);
        }
      }
    } finally {
      this.isStreaming.set(false);
      this.activeTool.set(null);
    }
  }

  private handleAgUiEvent(event: any): void {
    switch (event.type) {
      case 'STATE_SNAPSHOT':
        if (event.snapshot?.points) {
          this.points.set(event.snapshot.points);
        }
        break;

      case 'TOOL_CALL_START':
        this.activeTool.set(event.toolCallName);
        break;

      case 'TOOL_CALL_END':
        this.activeTool.set(null);
        break;

      case 'TEXT_MESSAGE_START':
        this.messages.update(m => [...m, { id: event.messageId, role: 'assistant', content: '' }]);
        break;

      case 'TEXT_MESSAGE_CONTENT':
        this.messages.update(m =>
          m.map(msg => msg.id === event.messageId
            ? { ...msg, content: msg.content + event.delta }
            : msg
          )
        );
        break;

      case 'ACTIVITY_SNAPSHOT':
      case 'CUSTOM': {
        const operations = event.content?.operations ?? event.value?.operations;
        if (Array.isArray(operations) && operations.length > 0) {
          this.a2uiProcessor.processMessages(operations);
          const surfaceId = operations[0]?.surfaceId ?? 'default-surface';

          this.messages.update(m => {
            const last = m[m.length - 1];
            if (last && last.role === 'assistant') {
              return m.map((msg, idx) => idx === m.length - 1 ? { ...msg, surfaceId } : msg);
            }
            return [...m, { id: crypto.randomUUID(), role: 'assistant', content: '', surfaceId }];
          });
        }
        break;
      }
    }
  }
}
