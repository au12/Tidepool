# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.json.** { kotlinx.serialization.KSerializer serializer(...); }
-keep,includedescriptorclasses class app.tidepool.android.**$$serializer { *; }
-keepclassmembers class app.tidepool.android.** { *** Companion; }
-keepclasseswithmembers class app.tidepool.android.** { kotlinx.serialization.KSerializer serializer(...); }
-keep class app.tidepool.android.downloads.DownloadWorker { *; }
