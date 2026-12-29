import { createServer, type RequestListener } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Server, type Socket } from 'node:net';

export interface TestServer {
  port: number;
  connections: () => number;
  close: () => Promise<void>;
}

async function listen(server: Server, host = '127.0.0.1', port = 0): Promise<TestServer> {
  let count = 0;
  const open = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    count += 1;
    open.add(socket);
    socket.on('error', () => undefined);
    socket.once('close', () => open.delete(socket));
  });
  await new Promise<void>((done) => server.listen(port, host, done));
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => count,
    close: () =>
      new Promise((done) => {
        for (const socket of open) socket.destroy();
        server.close(() => done());
      }),
  };
}

export const webServer = (listener: RequestListener, host?: string, port?: number): Promise<TestServer> => listen(createServer(listener), host, port);
export const tcpServer = (onSocket: (socket: Socket) => void): Promise<TestServer> => listen(createTcpServer(onSocket));
