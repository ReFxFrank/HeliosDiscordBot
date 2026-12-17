#include "board.h"

#include <Arduino.h>

#include <cstring>

namespace board {

Driver driverFromStore(const char* value) {
  if (value && std::strcmp(value, "ili9341") == 0) return Driver::Ili9341;
  if (value && std::strcmp(value, "st7789n") == 0) return Driver::St7789Native;
  return Driver::St7789Cyd2Usb;
}

const char* driverStore(Driver driver) {
  switch (driver) {
    case Driver::Ili9341: return "ili9341";
    case Driver::St7789Native: return "st7789n";
    case Driver::St7789Cyd2Usb: break;
  }
  return "st7789";
}

const char* driverWire(Driver driver) { return driver == Driver::Ili9341 ? "ili9341" : "st7789"; }

const char* driverLabel(Driver driver) {
  switch (driver) {
    case Driver::Ili9341: return "ILI9341";
    case Driver::St7789Native: return "ST7789 alt";
    case Driver::St7789Cyd2Usb: break;
  }
  return "ST7789";
}

Driver nextDriver(Driver driver) {
  switch (driver) {
    case Driver::St7789Cyd2Usb: return Driver::Ili9341;
    case Driver::Ili9341: return Driver::St7789Native;
    case Driver::St7789Native: break;
  }
  return Driver::St7789Cyd2Usb;
}

Display::Display() {
  configureBus();
  configureTouch();
  configureLight();
}

void Display::configureBus() {
  auto cfg = bus_.config();
  cfg.spi_host = SPI2_HOST;  // HSPI
  cfg.spi_mode = 0;
  cfg.freq_write = 40000000;
  cfg.freq_read = 16000000;
  cfg.spi_3wire = false;
  cfg.use_lock = true;
  cfg.dma_channel = SPI_DMA_CH_AUTO;
  cfg.pin_sclk = 14;
  cfg.pin_mosi = 13;
  cfg.pin_miso = 12;
  cfg.pin_dc = 2;
  bus_.config(cfg);
}

void Display::configurePanel(lgfx::Panel_Device& panel, bool invert, bool swapRedBlue) {
  panel.setBus(&bus_);
  auto cfg = panel.config();
  cfg.pin_cs = 15;
  cfg.pin_rst = -1;
  cfg.pin_busy = -1;
  cfg.memory_width = 240;
  cfg.memory_height = 320;
  cfg.panel_width = 240;
  cfg.panel_height = 320;
  cfg.offset_x = 0;
  cfg.offset_y = 0;
  cfg.offset_rotation = 0;
  cfg.dummy_read_pixel = 8;
  cfg.dummy_read_bits = 1;
  cfg.readable = false;  // never read back: some CYD panels' MISO isn't wired for it
  cfg.invert = invert;
  cfg.rgb_order = swapRedBlue;
  cfg.dlen_16bit = false;
  cfg.bus_shared = false;
  panel.config(cfg);
  panel.setTouch(&touch_);
  panel.setLight(&light_);
}

void Display::configureTouch() {
  auto cfg = touch_.config();
  // Raw ranges before calibration (the first boot calibrates and stores its own).
  cfg.x_min = 300;
  cfg.x_max = 3900;
  cfg.y_min = 200;
  cfg.y_max = 3700;
  cfg.pin_int = 36;
  cfg.bus_shared = false;
  cfg.offset_rotation = 0;
  cfg.spi_host = SPI3_HOST;  // VSPI, its own pins
  cfg.freq = 1000000;
  cfg.pin_sclk = 25;
  cfg.pin_mosi = 32;
  cfg.pin_miso = 39;
  cfg.pin_cs = 33;
  touch_.config(cfg);
}

void Display::configureLight() {
  auto cfg = light_.config();
  cfg.pin_bl = 21;
  cfg.invert = false;
  cfg.freq = 44100;
  cfg.pwm_channel = 7;
  light_.config(cfg);
}

bool Display::start(Driver driver, bool swapRedBlue, bool flipped) {
  flipped_ = flipped;
  switch (driver) {
    case Driver::Ili9341:
      configurePanel(ili9341_, false, swapRedBlue);
      setPanel(&ili9341_);
      break;
    case Driver::St7789Native:
      // IPS ST7789 panels show true colours with inversion on.
      configurePanel(st7789_, true, swapRedBlue);
      setPanel(&st7789_);
      break;
    case Driver::St7789Cyd2Usb:
      configurePanel(ili9341_, true, swapRedBlue);
      setPanel(&ili9341_);
      break;
  }
  if (!init()) return false;
  if (driver == Driver::St7789Cyd2Usb) {
    // The CYD2USB fix (witnessmenow's cyd2usb notes): select gamma curve 2,
    // then 1, after the ILI9341 init, so the ST7789's colours come out right.
    startWrite();
    writeCommand(0x26);
    writeData(2);
    endWrite();
    delay(120);
    startWrite();
    writeCommand(0x26);
    writeData(1);
    endWrite();
  }
  setRotation(landscapeRotation());
  return true;
}

}  // namespace board
