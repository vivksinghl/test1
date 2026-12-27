// microSD over SPI: the block driver behind FatFs.
// Protocol: SD Physical Layer Simplified Specification, chapter 7 (SPI mode).
#include "board.h"
#include "ff.h"
#include "diskio.h"

namespace {
bool initialized = false;
bool blockAddressed = false;      // SDHC/SDXC cards take block numbers, not byte offsets

uint8_t exchange(uint8_t out) {
  uint8_t in = 0xFF;
  HAL_SPI_TransmitReceive(&board::sdSpi, &out, &in, 1, 10);
  return in;
}
void deselect() {
  HAL_GPIO_WritePin(SD_CS_PORT, SD_CS_PIN, GPIO_PIN_SET);
  exchange(0xFF);                 // lets the card release MISO
}
bool waitReady(uint32_t timeoutMs) {
  const uint32_t start = HAL_GetTick();
  do {
    if (exchange(0xFF) == 0xFF) return true;
  } while (HAL_GetTick() - start < timeoutMs);
  return false;
}
bool select() {
  HAL_GPIO_WritePin(SD_CS_PORT, SD_CS_PIN, GPIO_PIN_RESET);
  exchange(0xFF);
  if (waitReady(300)) return true;
  deselect();
  return false;
}

uint8_t command(uint8_t index, uint32_t argument) {
  if (index & 0x80) {             // ACMD: send CMD55 first
    index &= 0x7F;
    const uint8_t r = command(55, 0);
    if (r > 1) return r;
  }
  deselect();
  if (index == 0) {               // the card is not in SPI mode yet, so do not wait for it
    HAL_GPIO_WritePin(SD_CS_PORT, SD_CS_PIN, GPIO_PIN_RESET);
    exchange(0xFF);
  } else if (!select()) {
    return 0xFF;
  }
  uint8_t crc = 0x01;
  if (index == 0) crc = 0x95;     // CRC is only checked for CMD0 and CMD8
  if (index == 8) crc = 0x87;
  uint8_t frame[6] = { static_cast<uint8_t>(0x40 | index), static_cast<uint8_t>(argument >> 24),
                       static_cast<uint8_t>(argument >> 16), static_cast<uint8_t>(argument >> 8),
                       static_cast<uint8_t>(argument), crc };
  HAL_SPI_Transmit(&board::sdSpi, frame, sizeof frame, 10);
  __HAL_SPI_CLEAR_OVRFLAG(&board::sdSpi);
  if (index == 12) exchange(0xFF);
  uint8_t r = 0xFF;
  for (int i = 0; i < 10 && (r & 0x80); i++) r = exchange(0xFF);
  return r;
}

bool receiveBlock(uint8_t* data, unsigned length) {
  const uint32_t start = HAL_GetTick();
  uint8_t token;
  do { token = exchange(0xFF); } while (token == 0xFF && HAL_GetTick() - start < 200);
  if (token != 0xFE) return false;
  for (unsigned i = 0; i < length; i++) data[i] = 0xFF;
  if (HAL_SPI_TransmitReceive(&board::sdSpi, data, data, length, 100) != HAL_OK) return false;
  exchange(0xFF); exchange(0xFF);   // CRC, not checked
  return true;
}

bool sendBlock(const uint8_t* data, uint8_t token) {
  if (!waitReady(500)) return false;
  exchange(token);
  if (token == 0xFD) return true;   // stop token, no data
  if (HAL_SPI_Transmit(&board::sdSpi, const_cast<uint8_t*>(data), 512, 100) != HAL_OK) return false;
  __HAL_SPI_CLEAR_OVRFLAG(&board::sdSpi);
  exchange(0xFF); exchange(0xFF);
  return (exchange(0xFF) & 0x1F) == 0x05;   // data accepted
}
constexpr uint8_t ACMD = 0x80;
}  // namespace

extern "C" DSTATUS disk_status(BYTE drive) { return drive == 0 && initialized ? 0 : STA_NOINIT; }

extern "C" DSTATUS disk_initialize(BYTE drive) {
  if (drive != 0) return STA_NOINIT;
  initialized = false;
  board::sdSpiSlow();
  HAL_GPIO_WritePin(SD_CS_PORT, SD_CS_PIN, GPIO_PIN_SET);
  for (int i = 0; i < 10; i++) exchange(0xFF);   // at least 74 clocks with CS high

  if (command(0, 0) == 1 && command(8, 0x1AA) == 1) {
    uint8_t r7[4];
    for (uint8_t& b : r7) b = exchange(0xFF);
    if (r7[2] == 0x01 && r7[3] == 0xAA) {
      const uint32_t start = HAL_GetTick();
      uint8_t r;
      do { r = command(ACMD | 41, 0x40000000); } while (r == 1 && HAL_GetTick() - start < 1000);
      if (r == 0 && command(58, 0) == 0) {
        uint8_t ocr[4];
        for (uint8_t& b : ocr) b = exchange(0xFF);
        blockAddressed = ocr[0] & 0x40;
        initialized = blockAddressed || command(16, 512) == 0;
      }
    }
  }
  deselect();
  if (initialized) board::sdSpiFast();
  return initialized ? 0 : STA_NOINIT;
}

extern "C" DRESULT disk_read(BYTE drive, BYTE* data, LBA_t sector, UINT count) {
  if (drive != 0 || !initialized) return RES_NOTRDY;
  const uint32_t address = blockAddressed ? sector : sector * 512;
  bool ok = command(count == 1 ? 17 : 18, address) == 0;
  for (UINT i = 0; ok && i < count; i++) ok = receiveBlock(data + 512 * i, 512);
  if (count > 1) command(12, 0);
  deselect();
  return ok ? RES_OK : RES_ERROR;
}

extern "C" DRESULT disk_write(BYTE drive, const BYTE* data, LBA_t sector, UINT count) {
  if (drive != 0 || !initialized) return RES_NOTRDY;
  const uint32_t address = blockAddressed ? sector : sector * 512;
  bool ok = command(count == 1 ? 24 : 25, address) == 0;
  for (UINT i = 0; ok && i < count; i++) ok = sendBlock(data + 512 * i, count == 1 ? 0xFE : 0xFC);
  if (count > 1) sendBlock(nullptr, 0xFD);
  deselect();
  return ok ? RES_OK : RES_ERROR;
}

extern "C" DRESULT disk_ioctl(BYTE drive, BYTE request, void* buffer) {
  if (drive != 0 || !initialized) return RES_NOTRDY;
  DRESULT result = RES_ERROR;
  switch (request) {
    case CTRL_SYNC:
      if (select()) result = RES_OK;
      break;
    case GET_SECTOR_COUNT: {
      uint8_t csd[16];
      if (command(9, 0) == 0 && receiveBlock(csd, 16) && (csd[0] >> 6) == 1) {
        const uint32_t size = ((csd[7] & 0x3F) << 16) | (csd[8] << 8) | csd[9];
        *static_cast<LBA_t*>(buffer) = (size + 1) * 1024;
        result = RES_OK;
      }
      break;
    }
    case GET_BLOCK_SIZE:
      *static_cast<DWORD*>(buffer) = 128;
      result = RES_OK;
      break;
    default:
      result = RES_PARERR;
  }
  deselect();
  return result;
}
