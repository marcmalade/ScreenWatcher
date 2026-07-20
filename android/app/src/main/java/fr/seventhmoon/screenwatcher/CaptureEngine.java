package fr.seventhmoon.screenwatcher;

import java.io.File;

interface CaptureEngine {
    void start() throws Exception;
    File stop() throws Exception;
    String mode();
}
