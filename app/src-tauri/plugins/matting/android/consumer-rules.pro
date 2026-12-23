# 随库传给使用方（app 模块）的混淆规则：
# - Tauri 反射实例化插件类，类名不能被改写
# - ONNX Runtime 的 Java 类与 JNI 方法名一一对应，同样不能改
-keep class ai.onnxruntime.** { *; }
-keep class com.wristry.app.matting.** { *; }
