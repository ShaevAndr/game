using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace ElementalTactics
{
    public static class PrototypeBuild
    {
        private const string ScenePath = "Assets/Generated/HomeBase.unity";
        private const string SurfacePath = "Assets/Generated/Resources/BaseSurface.mat";

        [MenuItem("Стихии/Запустить базу")]
        public static void Play()
        {
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            EnsureAssets(openForPlay: true);
            if (EditorSceneManager.GetActiveScene().path != ScenePath)
                EditorSceneManager.OpenScene(ScenePath);
            EditorApplication.isPlaying = true;
        }

        [MenuItem("Стихии/Собрать Web")]
        public static void Web()
        {
            PlayerSettings.WebGL.template = "PROJECT:Prototype";
            PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
            Build(BuildTarget.WebGL, "unity-web", BuildOptions.Development);
        }

        [MenuItem("Стихии/Собрать Android APK")]
        public static void Android()
        {
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.AutoRotation;
            PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.Android, "game.elementaltactics.baseprototype");
            EditorUserBuildSettings.buildAppBundle = false;
            Build(BuildTarget.Android, Path.Combine("unity-android", "BasePrototype.apk"), BuildOptions.Development);
        }

        private static void Build(BuildTarget platform, string relative, BuildOptions options)
        {
            if (EditorUserBuildSettings.activeBuildTarget != platform)
                throw new BuildFailedException($"Сначала активируйте платформу {platform} в Build Profiles.");
            EnsureAssets();
            PlayerSettings.productName = "Стихии — личная база";
            var output = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", ".local", relative));
            Directory.CreateDirectory(platform == BuildTarget.WebGL ? output : Path.GetDirectoryName(output));
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = output,
                target = platform,
                options = options,
            });
            if (report.summary.result != BuildResult.Succeeded)
                throw new BuildFailedException("Не собран прототип: " + report.summary.result);
            Debug.Log($"Прототип собран: {output}");
        }

        private static void EnsureAssets(bool openForPlay = false)
        {
            PlayerSettings.insecureHttpOption = InsecureHttpOption.DevelopmentOnly;
            if (!AssetDatabase.IsValidFolder("Assets/Generated"))
                AssetDatabase.CreateFolder("Assets", "Generated");
            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(ScenePath) == null)
            {
                var mode = openForPlay ? NewSceneMode.Single : NewSceneMode.Additive;
                var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, mode);
                if (!EditorSceneManager.SaveScene(scene, ScenePath))
                    throw new InvalidOperationException("Не удалось создать сцену базы.");
                if (!openForPlay) EditorSceneManager.CloseScene(scene, true);
            }
            if (!AssetDatabase.IsValidFolder("Assets/Generated/Resources"))
                AssetDatabase.CreateFolder("Assets/Generated", "Resources");
            if (AssetDatabase.LoadAssetAtPath<Material>(SurfacePath) == null)
            {
                AssetDatabase.CreateAsset(new Material(Shader.Find("Standard")), SurfacePath);
                AssetDatabase.SaveAssets();
            }
        }
    }
}
