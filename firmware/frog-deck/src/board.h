#pragma once
#include <LovyanGFX.hpp>

// The ESP32-2432S028R "Cheap Yellow Display". Pins from
// github.com/witnessmenow/ESP32-Cheap-Yellow-Display (PINS.md):
//   TFT (HSPI / SPI2): MOSI 13, MISO 12, SCK 14, CS 15, DC 2, backlight 21
//   touch XPT2046 (VSPI / SPI3): CLK 25, MOSI 32, MISO 39, CS 33, IRQ 36
//   BOOT button: GPIO 0
namespace board {

constexpr int kPinBoot = 0;

/** The screen types the setup page and Settings offer. */
enum class Driver : uint8_t {
  /** The two-USB "CYD2USB" board: ST7789, colours not inverted. */
  St7789Cyd2Usb,
  /** The original CYD (ILI9341). */
  Ili9341,
  /** ST7789 with colours inverted, for IPS panels. */
  St7789Native,
};

/** As stored in NVS: "st7789", "ili9341", "st7789n". Unknown → the default (St7789Cyd2Usb). */
Driver driverFromStore(const char* value);
const char* driverStore(Driver driver);
/** As sent in hello (DECK_DEVICE_DRIVERS): "st7789" or "ili9341". */
const char* driverWire(Driver driver);
/** For the screen and the setup page. */
const char* driverLabel(Driver driver);
Driver nextDriver(Driver driver);

/** The board's own Wi-Fi address. Works before the radio is on (WiFi.macAddress() gives zeros then). */
void wifiMac(uint8_t mac[6]);

class Display : public lgfx::LGFX_Device {
 public:
  Display();
  /** Picks the panel, sets it up and initialises the screen (landscape; flipped = rotated 180°). */
  bool start(Driver driver, bool swapRedBlue, bool flipped);
  uint8_t landscapeRotation() const { return flipped_ ? 3 : 1; }

 private:
  void configureBus();
  void configurePanel(lgfx::Panel_Device& panel, bool invert, bool swapRedBlue);
  void configureTouch();
  void configureLight();

  lgfx::Bus_SPI bus_;
  lgfx::Panel_ILI9341 ili9341_;
  lgfx::Panel_ST7789 st7789_;
  lgfx::Touch_XPT2046 touch_;
  lgfx::Light_PWM light_;
  bool flipped_ = false;
};

}  // namespace board
