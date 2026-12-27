cmake_minimum_required(VERSION 3.22)
project(flight_computer C CXX ASM)

set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
set(CMAKE_C_FLAGS_RELEASE "-O2 -g")
set(CMAKE_CXX_FLAGS_RELEASE "-O2 -g")

# Every .cpp/.c file you add under src/ is compiled automatically.
file(GLOB APP_SOURCES CONFIGURE_DEPENDS src/*.cpp src/*.c)
file(GLOB HAL_SOURCES CONFIGURE_DEPENDS vendor/hal/Src/*.c)

add_executable(flight_computer
  ${APP_SOURCES}
  startup/startup_stm32l476xx.s)
add_library(vendor STATIC
  ${HAL_SOURCES}
  vendor/cmsis_device_l4/system_stm32l4xx.c
  vendor/fatfs/ff.c)

set(MCU_FLAGS -mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard)
foreach(t flight_computer vendor)
  target_compile_definitions(${t} PRIVATE STM32L476xx USE_HAL_DRIVER)
  target_include_directories(${t} PRIVATE include)
  target_include_directories(${t} SYSTEM PRIVATE
    vendor/cmsis vendor/cmsis_device_l4 vendor/hal/Inc vendor/fatfs)
  target_compile_options(${t} PRIVATE ${MCU_FLAGS} -ffunction-sections -fdata-sections
    # Keeps the binary independent of the folder it was built in.
    -ffile-prefix-map=${CMAKE_SOURCE_DIR}=. -ffile-prefix-map=${CMAKE_BINARY_DIR}=build
    $<$<COMPILE_LANGUAGE:CXX>:-fno-exceptions -fno-rtti -fno-threadsafe-statics>)
endforeach()
target_compile_options(flight_computer PRIVATE $<$<COMPILE_LANGUAGE:C,CXX>:-Wall -Wextra>)

set(LD_SCRIPT ${CMAKE_SOURCE_DIR}/startup/STM32L476RGTX_FLASH.ld)
target_link_libraries(flight_computer PRIVATE vendor m)
target_link_options(flight_computer PRIVATE ${MCU_FLAGS}
  -T${LD_SCRIPT} --specs=nano.specs --specs=nosys.specs -u _printf_float
  -Wl,--gc-sections -Wl,--build-id=sha1 -Wl,-Map=flight_computer.map
  -Wl,--no-warn-rwx-segments -Wl,--print-memory-usage)
set_target_properties(flight_computer PROPERTIES SUFFIX ".elf" LINK_DEPENDS ${LD_SCRIPT})
add_custom_command(TARGET flight_computer POST_BUILD
  COMMAND ${CMAKE_OBJCOPY} -O binary $<TARGET_FILE:flight_computer> flight_computer.bin
  BYPRODUCTS flight_computer.bin)
