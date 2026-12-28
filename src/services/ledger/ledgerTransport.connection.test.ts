import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEDGER_ERROR_MESSAGES } from "@/constants/ledger";

vi.mock("@ledgerhq/hw-transport-webhid", () => ({
  __esModule: true,
  default: { create: vi.fn() },
}));

import TransportWebHID from "@ledgerhq/hw-transport-webhid";
import { LedgerTransportService } from "./ledgerTransport";

// A device as hw-transport presents it. `unplug` fires its disconnect event.
const device = () => {
  const listeners: Record<string, (() => void) | undefined> = {};
  return {
    on: vi.fn((event: string, listener: () => void) => {
      listeners[event] = listener;
    }),
    close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    send: vi.fn<() => Promise<Buffer>>().mockResolvedValue(Buffer.from([0x90, 0x00])),
    unplug: () => listeners.disconnect?.(),
  };
};

// These run against the real LedgerTransportService. The connection id is
// what lets a multi-APDU sequence tell that the device it started on is
// gone (CIPH-QRLWEXT-35).
describe("LedgerTransportService connection id", () => {
  const create = vi.mocked(TransportWebHID.create);
  let service: LedgerTransportService;
  const hadHid = "hid" in navigator;

  beforeEach(() => {
    create.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    if (!hadHid) {
      Object.defineProperty(navigator, "hid", {
        value: {},
        configurable: true,
      });
    }
    service = new LedgerTransportService();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (!hadHid) Reflect.deleteProperty(navigator, "hid");
  });

  it("changes when a connection is opened, and stays while it is reused", async () => {
    create.mockResolvedValue(device() as never);
    const before = service.getConnectionId();

    await service.connect();
    const connected = service.getConnectionId();
    await service.connect();
    await service.send(0xe0, 0x03, 0, 0);

    expect(connected).not.toBe(before);
    expect(service.getConnectionId()).toBe(connected);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("changes when the device is unplugged, and again when one is connected in its place", async () => {
    const first = device();
    create.mockResolvedValueOnce(first as never);
    await service.connect();
    const firstId = service.getConnectionId();

    first.unplug();

    expect(service.isConnected()).toBe(false);
    const unpluggedId = service.getConnectionId();
    expect(unpluggedId).not.toBe(firstId);

    // send() connects on its own: this is the silent reconnect a sequence
    // must be able to notice.
    create.mockResolvedValueOnce(device() as never);
    await service.send(0xe0, 0x05, 0, 1);

    expect(service.isConnected()).toBe(true);
    expect(service.getConnectionId()).not.toBe(firstId);
    expect(service.getConnectionId()).not.toBe(unpluggedId);
  });

  it("changes on disconnect(), which drops the connection before closing it", async () => {
    const connectedDevice = device();
    let finishClose: () => void = () => undefined;
    // close() waits for an exchange that is under way, e.g. a prompt the
    // user has not answered.
    connectedDevice.close.mockReturnValue(
      new Promise<void>((resolve) => {
        finishClose = resolve;
      }),
    );
    create.mockResolvedValue(connectedDevice as never);
    await service.connect();
    const connected = service.getConnectionId();

    const disconnecting = service.disconnect();

    expect(service.isConnected()).toBe(false);
    expect(service.getConnectionId()).not.toBe(connected);
    finishClose();
    await disconnecting;
    expect(connectedDevice.close).toHaveBeenCalledTimes(1);
  });

  it("does not report a disconnect of a connection it has closed itself or replaced", async () => {
    const first = device();
    const second = device();
    create.mockResolvedValueOnce(first as never).mockResolvedValueOnce(
      second as never,
    );
    const onDisconnect = vi.fn();
    service.onDisconnect(onDisconnect);
    await service.connect();
    await service.disconnect();
    await service.connect();
    const current = service.getConnectionId();

    // The late event of the first device says nothing about the second.
    first.unplug();

    expect(onDisconnect).not.toHaveBeenCalled();
    expect(service.isConnected()).toBe(true);
    expect(service.getConnectionId()).toBe(current);

    second.unplug();
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it("changes when an exchange fails because the device was disconnected", async () => {
    const connectedDevice = device();
    connectedDevice.send.mockRejectedValue(new Error("device disconnected"));
    create.mockResolvedValue(connectedDevice as never);
    await service.connect();
    const connected = service.getConnectionId();

    await expect(service.send(0xe0, 0x06, 0, 0)).rejects.toThrow(
      LEDGER_ERROR_MESSAGES.DEVICE_DISCONNECTED,
    );

    expect(service.isConnected()).toBe(false);
    expect(service.getConnectionId()).not.toBe(connected);
  });

  // The WebHID transport reports the unplugging, but leaves the exchange
  // that was waiting for the device's answer pending for good.
  it("fails an exchange the device is unplugged before answering", async () => {
    const first = device();
    first.send.mockReturnValue(new Promise<Buffer>(() => undefined));
    create.mockResolvedValueOnce(first as never);
    await service.connect();

    const exchange = service.send(0xe0, 0x05, 0, 1);
    const outcome = expect(exchange).rejects.toThrow(
      LEDGER_ERROR_MESSAGES.DEVICE_DISCONNECTED,
    );
    await Promise.resolve();
    first.unplug();
    await outcome;

    // The next exchange goes to the device connected in its place.
    const second = device();
    create.mockResolvedValueOnce(second as never);
    await expect(service.send(0xe0, 0x03, 0, 0)).resolves.toEqual(
      Buffer.from([0x90, 0x00]),
    );
    expect(second.send).toHaveBeenCalledTimes(1);
  });

  it("fails an exchange that is under way when the connection is dropped", async () => {
    const connectedDevice = device();
    connectedDevice.send.mockReturnValue(new Promise<Buffer>(() => undefined));
    // close() waits for that exchange, and so does not return either.
    connectedDevice.close.mockReturnValue(new Promise<void>(() => undefined));
    create.mockResolvedValue(connectedDevice as never);
    await service.connect();

    const outcome = expect(service.send(0xe0, 0x05, 0, 1)).rejects.toThrow(
      LEDGER_ERROR_MESSAGES.DEVICE_DISCONNECTED,
    );
    await Promise.resolve();
    void service.disconnect();

    await outcome;
  });

  it("leaves an exchange alone when a connection it does not use is lost", async () => {
    const first = device();
    const second = device();
    let answer: (response: Buffer) => void = () => undefined;
    second.send.mockReturnValue(
      new Promise<Buffer>((resolve) => {
        answer = resolve;
      }),
    );
    create.mockResolvedValueOnce(first as never).mockResolvedValueOnce(
      second as never,
    );
    await service.connect();
    await service.disconnect();

    const exchange = service.send(0xe0, 0x05, 0, 1);
    await Promise.resolve();
    await Promise.resolve();
    // The late event of the first device.
    first.unplug();
    answer(Buffer.from([0x90, 0x00]));

    await expect(exchange).resolves.toEqual(Buffer.from([0x90, 0x00]));
  });
});
