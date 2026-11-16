import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.rmi.server.RMISocketFactory;

public class LoopbackTlc {
  public static void main(String[] args) throws Exception {
    InetAddress loopback = InetAddress.getByAddress(new byte[] {127, 0, 0, 1});
    RMISocketFactory.setSocketFactory(new RMISocketFactory() {
      public ServerSocket createServerSocket(int port) throws IOException {
        return new ServerSocket(port, 50, loopback);
      }

      public Socket createSocket(String host, int port) throws IOException {
        return new Socket(host, port);
      }
    });
    tlc2.TLC.main(args);
  }
}
