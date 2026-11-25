package com.superindex

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/**
 * SuperIndexOverlayPackage — registers SuperIndexOverlayModule with React
 * Native so JS can call NativeModules.SuperIndexOverlay (window, files, walkers).
 *
 * Discovered automatically by buildPlugin.sh's
 * find_manual_react_packages_from_application parser, which scans
 * MainApplication.kt for `add(SuperIndexOverlayPackage())` and triggers
 * the gradle native build whenever a custom ReactPackage is found.
 */
class SuperIndexOverlayPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
      listOf(SuperIndexOverlayModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}
