# 本插件不参与混淆（Tauri 通过类名反射实例化，改名会直接找不到类；
# ONNX Runtime 的 JNI 绑定也依赖原始类名/方法名）
-keep class ai.onnxruntime.** { *; }
-keep class com.wristry.app.matting.** { *; }
