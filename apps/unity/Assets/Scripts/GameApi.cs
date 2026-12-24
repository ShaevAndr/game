using System;
using System.Collections;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

namespace ElementalTactics
{
    internal sealed class Reply<T> where T : class
    {
        public T Data;
        public long Status;
        public string Error;
        public bool Succeeded => Data != null;
        public bool Rejected => Status >= 400 && Status < 500 && Status != 408 && Status != 429;
    }

    [Serializable] internal sealed class RecordList { public NamedRecord[] items; }

    internal sealed class GameApi
    {
        [Serializable] private sealed class ErrorBody { public string message; }

        public string Origin { get; }
        public string Token { private get; set; }

        public GameApi(string origin) => Origin = origin;

        public static string ParseOrigin(string value)
        {
            if (!Uri.TryCreate(value.Trim(), UriKind.Absolute, out var url) ||
                (url.Scheme != "https" && url.Scheme != "http") || string.IsNullOrEmpty(url.Host) ||
                !string.IsNullOrEmpty(url.UserInfo) || url.AbsolutePath != "/" ||
                !string.IsNullOrEmpty(url.Query) || !string.IsNullOrEmpty(url.Fragment))
                return null;
            return url.GetLeftPart(UriPartial.Authority);
        }

        public IEnumerator Send<T>(string path, string body, Reply<T> reply) where T : class =>
            Send(path, body, reply, JsonUtility.FromJson<T>);

        public IEnumerator ReadRecords(string path, Reply<RecordList> reply) =>
            Send(path, null, reply, payload => JsonUtility.FromJson<RecordList>("{\"items\":" + payload + "}"));

        private IEnumerator Send<T>(string path, string body, Reply<T> reply, Func<string, T> parse) where T : class
        {
            using var request = new UnityWebRequest(Origin + "/api/v1" + path, body == null ? "GET" : "POST");
            request.timeout = 12;
            request.downloadHandler = new DownloadHandlerBuffer();
            if (!string.IsNullOrEmpty(Token)) request.SetRequestHeader("Authorization", "Bearer " + Token);
            if (body != null)
            {
                request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
                request.SetRequestHeader("Content-Type", "application/json");
            }

            UnityWebRequestAsyncOperation operation = null;
            try { operation = request.SendWebRequest(); }
            catch (InvalidOperationException error) { reply.Error = error.Message; }
            if (operation == null) yield break;
            yield return operation;
            reply.Status = request.responseCode;
            var payload = request.downloadHandler.text;
            if (request.result == UnityWebRequest.Result.Success)
            {
                try { reply.Data = parse(payload); }
                catch (ArgumentException) { }
                if (!reply.Succeeded) reply.Error = "Сервер вернул неожиданный ответ.";
                yield break;
            }

            try { reply.Error = JsonUtility.FromJson<ErrorBody>(payload)?.message; }
            catch (ArgumentException) { }
            if (string.IsNullOrEmpty(reply.Error))
                reply.Error = reply.Status == 0 ? "Нет соединения с игровым сервером." : $"Ошибка сервера ({reply.Status}).";
        }
    }
}
