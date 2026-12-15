package dev.muster.mobile

import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import kotlinx.coroutines.*

class MusterWindowManagerPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(MusterWindowManagerModule(reactContext))
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<in Nothing, in Nothing>> =
        emptyList()
}

class MusterWindowManagerModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context), LifecycleEventListener {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var collection: Job? = null
    private var listening = false
    override fun getName() = "MusterWindowManager"

    override fun initialize() {
        super.initialize()
        context.addLifecycleEventListener(this)
    }

    @ReactMethod fun addListener(event: String) {}
    @ReactMethod fun removeListeners(count: Double) {}
    @ReactMethod fun start() { scope.launch { listening = true; observe() } }
    @ReactMethod fun stop() { scope.launch { listening = false; reset() } }

    private fun reset() {
        collection?.cancel()
        collection = null
    }

    private fun observe() {
        val activity = context.currentActivity ?: return
        if (!listening || collection?.isActive == true) return
        collection = scope.launch {
            WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { info ->
                val density = activity.resources.displayMetrics.density.toDouble()
                val features = Arguments.createArray()
                for (fold in info.displayFeatures.filterIsInstance<FoldingFeature>()) {
                    val rect = fold.bounds
                    val bounds = Arguments.createMap().apply {
                        putDouble("left", rect.left / density)
                        putDouble("right", rect.right / density)
                        putDouble("top", rect.top / density)
                        putDouble("bottom", rect.bottom / density)
                    }
                    features.pushMap(Arguments.createMap().apply {
                        putMap("bounds", bounds)
                        putString("orientation", if (fold.orientation == FoldingFeature.Orientation.HORIZONTAL) "horizontal" else "vertical")
                        putString("state", if (fold.state == FoldingFeature.State.HALF_OPENED) "half-opened" else "flat")
                        putBoolean("separating", fold.isSeparating)
                        putBoolean("occluding", fold.occlusionType == FoldingFeature.OcclusionType.FULL)
                    })
                }
                val decor = activity.window.decorView
                val snapshot = Arguments.createMap().apply {
                    putDouble("width", decor.width / density)
                    putDouble("height", decor.height / density)
                    putArray("features", features)
                }
                context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("MusterWindowLayout", snapshot)
            }
        }
    }
    override fun onHostResume() = observe()
    override fun onHostPause() = reset()
    override fun onHostDestroy() = reset()
    override fun invalidate() {
        context.removeLifecycleEventListener(this)
        scope.cancel()
        super.invalidate()
    }
}
