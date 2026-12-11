package com.busreservation.ui;

import java.awt.Desktop;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;

public final class MainApp {
    private static final URI CUSTOMER_URL = URI.create("http://127.0.0.1:8766/customer");
    private static final URI HEALTH_URL = URI.create("http://127.0.0.1:8766/api/trips");

    private MainApp() {
    }

    public static void main(String[] args) {
        try {
            if (isSmartBusRunning()) {
                openPassengerPage();
                return;
            }

            Path projectRoot = findProjectRoot();
            Process server = new ProcessBuilder(
                    "python", projectRoot.resolve("smartbus_server.py").toString(), "--open-browser")
                    .directory(projectRoot.toFile())
                    .inheritIO()
                    .start();

            long deadline = System.currentTimeMillis() + 10_000;
            while (System.currentTimeMillis() < deadline) {
                if (isSmartBusRunning()) {
                    server.waitFor();
                    return;
                }
                if (!server.isAlive()) {
                    throw new IOException("SmartBus server stopped during startup. "
                            + "If this is the first run, create the administrator with "
                            + "\"python smartbus_server.py --create-admin\" first.");
                }
                Thread.sleep(250);
            }
            throw new IOException("SmartBus server did not start within 10 seconds.");
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            System.err.println("SmartBus launch was interrupted.");
        } catch (IOException exception) {
            System.err.println("Could not open the updated SmartBus website: " + exception.getMessage());
        }
    }

    private static Path findProjectRoot() throws IOException {
        Path directory = Path.of("").toAbsolutePath();
        while (directory != null) {
            if (Files.isRegularFile(directory.resolve("smartbus_server.py"))) {
                return directory;
            }
            directory = directory.getParent();
        }
        throw new IOException("Could not find smartbus_server.py. Open the SmartBus project folder in VS Code.");
    }

    private static boolean isSmartBusRunning() {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) HEALTH_URL.toURL().openConnection();
            connection.setConnectTimeout(350);
            connection.setReadTimeout(350);
            return connection.getResponseCode() == HttpURLConnection.HTTP_OK;
        } catch (IOException exception) {
            return false;
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private static void openPassengerPage() throws IOException {
        if (!Desktop.isDesktopSupported()) {
            throw new IOException("A desktop browser could not be opened. Visit " + CUSTOMER_URL + ".");
        }
        Desktop.getDesktop().browse(CUSTOMER_URL);
    }
}
