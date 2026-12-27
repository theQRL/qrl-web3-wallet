/**
 * Ledger Transport Layer - WebHID wrapper with Speculos emulator support.
 *
 * ARCHITECTURE (Production - Real Device):
 * ┌─────────────────────────────────────────────────────────────┐
 * │  LedgerService (business logic)                             │
 * │      ↓                                                      │
 * │  LedgerTransport (this file - WebHID abstraction)           │
 * │      ↓                                                      │
 * │  @ledgerhq/hw-transport-webhid (Ledger library)             │
 * │      ↓                                                      │
 * │  WebHID API (browser)                                       │
 * │      ↓                                                      │
 * │  USB Driver (operating system)                              │
 * │      ↓                                                      │
 * │  Ledger Device (physical device)                            │
 * └─────────────────────────────────────────────────────────────┘
 *
 * ARCHITECTURE (Development - Speculos Emulator):
 * ┌─────────────────────────────────────────────────────────────┐
 * │  LedgerService (business logic)                             │
 * │      ↓                                                      │
 * │  LedgerTransport (this file - delegates to Speculos)        │
 * │      ↓                                                      │
 * │  SpeculosTransport (HTTP client)                            │
 * │      ↓                                                      │
 * │  fetch() API → HTTP POST to localhost:5000/apdu             │
 * │      ↓                                                      │
 * │  Speculos Emulator (emulated Ledger app)                    │
 * └─────────────────────────────────────────────────────────────┘
 */

import TransportWebHID from "@ledgerhq/hw-transport-webhid";
import type Transport from "@ledgerhq/hw-transport";
import { LEDGER_CONFIG, LEDGER_ERROR_MESSAGES } from "@/constants/ledger";
import { speculosTransport, SpeculosTransportService } from "./speculosTransport";

/**
 * Check if Speculos mode is enabled via environment variable.
 * In Vite, environment variables are accessed via import.meta.env
 */
const USE_SPECULOS = import.meta.env.VITE_USE_SPECULOS === "true";

if (USE_SPECULOS) {
  console.log(
    "[LedgerTransport] SPECULOS MODE ENABLED - Using emulator instead of real device"
  );
}

/**
 * Transport interface that both WebHID and Speculos transports implement.
 */
export interface ILedgerTransport {
  isSupported(): boolean;
  isConnected(): boolean;
  /**
   * Identifies the current connection. The number changes every time a
   * connection is opened or lost, so a multi-APDU sequence can tell that
   * the device it started on is no longer the one it would be talking to.
   */
  getConnectionId(): number;
  connect(): Promise<unknown>;
  disconnect(): Promise<void>;
  send(
    cla: number,
    ins: number,
    p1: number,
    p2: number,
    data?: Buffer | Uint8Array
  ): Promise<Buffer>;
  onDisconnect(callback: () => void): void;
}

/**
 * Ledger Transport Service.
 *
 * Singleton responsible for:
 * - Establishing/closing connection with the device
 * - Sending APDU commands to the device
 * - Handling connection/disconnection events
 *
 */
export class LedgerTransportService implements ILedgerTransport {
  /** Active transport connection (null = disconnected) */
  private transport: Transport | null = null;

  /** Event callbacks */
  private onDisconnectCallback?: () => void;

  /** Incremented whenever a connection is opened or lost. */
  private connectionId = 0;

  /**
   * Fails the exchanges that are waiting for an answer on the current
   * connection. The WebHID transport leaves an exchange pending for good
   * when the device is unplugged before it answers.
   */
  private pendingExchanges = new Set<(error: Error) => void>();

  /**
   * See ILedgerTransport.getConnectionId().
   */
  getConnectionId(): number {
    return this.connectionId;
  }

  /**
   * Rejects every exchange that is still waiting on a connection that has
   * just been lost or dropped. Nothing is going to answer them.
   */
  private failPendingExchanges(): void {
    const pending = [...this.pendingExchanges];
    this.pendingExchanges.clear();
    for (const fail of pending) {
      fail(new Error(LEDGER_ERROR_MESSAGES.DEVICE_DISCONNECTED));
    }
  }

  /**
   * Checks if the browser supports WebHID.
   *
   * @returns true if WebHID is available
   */
  isSupported(): boolean {
    // Check synchronously - WebHID is available if navigator.hid exists
    // TransportWebHID.isSupported() returns Promise, but we need sync check
    return typeof navigator !== "undefined" && "hid" in navigator;
  }

  /**
   * Establishes connection with Ledger device.
   *
   * IMPORTANT - USER GESTURE:
   * This method MUST be called in response to user action
   * (e.g., button click). WebHID requires this for security.
   * Calling without user gesture will cause an error.
   *
   * FLOW:
   * 1. Check if there's already an active connection
   * 2. Open device selection dialog (controlled by browser)
   * 3. User selects Ledger device
   * 4. Establish WebHID connection
   * 5. Register disconnect handler
   *
   * @throws Error if connection fails
   * @returns Transport for sending APDU commands
   */
  async connect(): Promise<Transport> {
    // If already connected, return existing transport
    if (this.transport) {
      return this.transport;
    }

    // Check browser support
    if (!this.isSupported()) {
      throw new Error(LEDGER_ERROR_MESSAGES.WEBHID_NOT_SUPPORTED);
    }

    try {
      // TransportWebHID.create() will open device selection dialog
      // Dialog is controlled by browser (we cannot customize it)
      const transport = await TransportWebHID.create(
        LEDGER_CONFIG.CONNECTION_TIMEOUT
      );
      this.transport = transport;
      this.connectionId += 1;

      // Listen for device disconnection
      // (e.g., user unplugged USB cable)
      transport.on("disconnect", () => {
        console.log("[LedgerTransport] Device disconnected");
        // A connection that was closed here already, or replaced by a newer
        // one, has nothing left to report.
        if (this.transport !== transport) return;
        this.transport = null;
        this.connectionId += 1;
        this.failPendingExchanges();

        // Call callback if registered
        if (this.onDisconnectCallback) {
          this.onDisconnectCallback();
        }
      });

      console.log("[LedgerTransport] Connected successfully");
      return this.transport;
    } catch (error: unknown) {
      console.error("[LedgerTransport] Connection error:", error);

      // Map errors to readable messages
      if (error instanceof Error) {
        if (error.message?.includes("No device selected")) {
          // User closed dialog without selecting device
          throw new Error(LEDGER_ERROR_MESSAGES.DEVICE_NOT_FOUND);
        }
        if (error.message?.includes("Access denied")) {
          // No permission to access device
          throw new Error(LEDGER_ERROR_MESSAGES.CONNECTION_FAILED);
        }
      }

      throw new Error(LEDGER_ERROR_MESSAGES.CONNECTION_FAILED);
    }
  }

  /**
   * Disconnects the device.
   */
  async disconnect(): Promise<void> {
    const transport = this.transport;
    if (transport) {
      // Dropped first: close() waits for an exchange that is still under
      // way (a prompt the user has not answered, say), and nothing may be
      // sent over this connection in the meantime.
      this.transport = null;
      this.connectionId += 1;
      this.failPendingExchanges();
      try {
        await transport.close();
      } catch (error) {
        // Ignore close errors - device might already be disconnected
        console.warn("[LedgerTransport] Error closing transport:", error);
      }
    }
  }

  /**
   * Checks if device is connected.
   *
   * NOTE:
   * This method only checks internal state (whether we have transport object).
   * Device might have been physically disconnected - we only find out
   * when attempting to send a command.
   */
  isConnected(): boolean {
    return this.transport !== null;
  }

  /**
   * Registers callback called on disconnection.
   */
  onDisconnect(callback: () => void): void {
    this.onDisconnectCallback = callback;
  }

  /**
   * Sends APDU command to the device.
   *
   * APDU (Application Protocol Data Unit) is a standard format
   * for communication with smart cards and cryptographic devices.
   *
   * APDU STRUCTURE:
   * ┌───────┬───────┬───────┬───────┬───────┬─────────────┐
   * │  CLA  │  INS  │  P1   │  P2   │  Lc   │    DATA     │
   * │  1B   │  1B   │  1B   │  1B   │  1B   │   0-255B    │
   * └───────┴───────┴───────┴───────┴───────┴─────────────┘
   *
   * RESPONSE:
   * ┌─────────────────────────────┬───────────┬───────────┐
   * │            DATA             │    SW1    │    SW2    │
   * │          0-65535B           │    1B     │    1B     │
   * └─────────────────────────────┴───────────┴───────────┘
   *
   * SW1+SW2 (Status Word) = operation result code:
   * - 0x9000 = success
   * - 0x6985 = user rejected
   * - 0x6E00 = wrong app (CLA not supported)
   *
   * @param cla - Class byte (application identifier, e.g., 0xE0 for QRL v2.0)
   * @param ins - Instruction byte (operation code, e.g., 0x05 = GET_PUBLIC_KEY)
   * @param p1 - Parameter 1 (depends on instruction)
   * @param p2 - Parameter 2 (depends on instruction)
   * @param data - Optional input data
   * @returns Buffer with response (DATA + SW1 + SW2)
   */
  async send(
    cla: number,
    ins: number,
    p1: number,
    p2: number,
    data?: Buffer
  ): Promise<Buffer> {
    // Ensure we are connected
    const transport = await this.connect();

    // Settles as soon as this connection is lost, whatever the exchange
    // below does.
    let failExchange: (error: Error) => void = () => undefined;
    const connectionLost = new Promise<never>((_resolve, reject) => {
      failExchange = reject;
    });
    this.pendingExchanges.add(failExchange);

    try {
      // Send APDU command
      // Ledger library automatically handles:
      // - Packet formatting
      // - Retry on some errors
      // It does not end an exchange whose device is unplugged before it
      // answers, hence the race.
      const exchange = transport.send(cla, ins, p1, p2, data);
      // An exchange that lost the race settles, if ever, with nobody
      // waiting for it.
      exchange.catch(() => undefined);
      const response = await Promise.race([exchange, connectionLost]);
      return response;
    } catch (error: unknown) {
      // Check if device was disconnected
      if (error instanceof Error && error.message?.includes("disconnected")) {
        if (this.transport === transport) {
          this.transport = null;
          this.connectionId += 1;
          this.failPendingExchanges();
        }
        throw new Error(LEDGER_ERROR_MESSAGES.DEVICE_DISCONNECTED);
      }

      // Pass error through (will be handled by higher layer)
      throw error;
    } finally {
      this.pendingExchanges.delete(failExchange);
    }
  }

  /**
   * Sends raw data to the device.
   */
  async exchange(apdu: Buffer): Promise<Buffer> {
    const transport = await this.connect();
    return transport.exchange(apdu);
  }
}

/**
 * Wrapper that adapts SpeculosTransport to match LedgerTransportService interface.
 * Converts between Buffer and Uint8Array as needed.
 */
class SpeculosTransportWrapper implements ILedgerTransport {
  private speculos: SpeculosTransportService;

  /** Incremented whenever the emulator connection is opened or closed. */
  private connectionId = 0;

  constructor(speculos: SpeculosTransportService) {
    this.speculos = speculos;
  }

  isSupported(): boolean {
    return this.speculos.isSupported();
  }

  isConnected(): boolean {
    return this.speculos.isConnected();
  }

  getConnectionId(): number {
    return this.connectionId;
  }

  async connect(): Promise<void> {
    const wasConnected = this.speculos.isConnected();
    await this.speculos.connect();
    if (!wasConnected) this.connectionId += 1;
  }

  async disconnect(): Promise<void> {
    const wasConnected = this.speculos.isConnected();
    await this.speculos.disconnect();
    if (wasConnected) this.connectionId += 1;
  }

  async send(
    cla: number,
    ins: number,
    p1: number,
    p2: number,
    data?: Buffer | Uint8Array
  ): Promise<Buffer> {
    const uint8Data = data ? new Uint8Array(data) : undefined;
    const response = await this.speculos.send(cla, ins, p1, p2, uint8Data);
    return Buffer.from(response);
  }

  onDisconnect(callback: () => void): void {
    this.speculos.onDisconnect(callback);
  }

  /**
   * Access underlying Speculos transport for testing utilities.
   * Only available in Speculos mode.
   */
  getSpeculosTransport(): SpeculosTransportService {
    return this.speculos;
  }
}

/**
 * Export the appropriate transport based on environment.
 * - Production: LedgerTransportService (WebHID)
 * - Development with VITE_USE_SPECULOS=true: SpeculosTransportWrapper
 */
export const ledgerTransport: ILedgerTransport = USE_SPECULOS
  ? new SpeculosTransportWrapper(speculosTransport)
  : new LedgerTransportService();
