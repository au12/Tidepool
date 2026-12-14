package app.tidepool.android.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.tidepool.android.TidepoolApp
import app.tidepool.android.core.Api
import app.tidepool.android.core.ApiException
import app.tidepool.android.core.LoginResponse
import app.tidepool.android.ui.components.TidepoolMark
import app.tidepool.android.ui.theme.Pool
import app.tidepool.android.ui.theme.PoolBackground
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Composable
fun LoginScreen() {
    val app = TidepoolApp.instance
    var server by remember { mutableStateOf(app.prefs.lastServer) }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var mfaToken by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun finish(base: String, r: LoginResponse) {
        when (r.status) {
            "ok" -> {
                val t = r.token ?: run { error = "This Tidepool server is too old for the app. Update it and try again."; return }
                app.prefs.signIn(base, t, r.me)
            }
            "mfa" -> mfaToken = r.mfaToken
            "enroll" -> error = "Admins need to set up two-step sign-in in the Tidepool web app first, from home. Then sign in here."
            else -> error = "Unexpected sign-in response."
        }
    }

    fun submit() {
        if (busy) return
        error = null
        val base = Api.normalize(server) ?: run { error = "Enter your Tidepool address."; return }
        if (mfaToken == null && (username.isBlank() || password.isEmpty())) { error = "Enter your username and password."; return }
        busy = true
        scope.launch {
            try {
                val api = Api(base, null)
                val r: LoginResponse = if (mfaToken == null) {
                    api.post("/api/auth/login", buildJsonObject { put("username", username.trim()); put("password", password) }.toString())
                } else {
                    api.post("/api/auth/mfa", buildJsonObject { put("token", mfaToken!!); put("code", code.trim()) }.toString())
                }
                finish(base, r)
            } catch (e: ApiException.Offline) {
                error = "Couldn't reach the server. Check the address and your connection."
            } catch (e: Exception) {
                error = e.message
            }
            busy = false
        }
    }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = Pool.glass, unfocusedBorderColor = Pool.line, focusedContainerColor = Pool.surface.copy(alpha = 0.8f),
        unfocusedContainerColor = Pool.surface.copy(alpha = 0.8f), focusedLabelColor = Pool.glass, cursorColor = Pool.glass,
    )

    PoolBackground(tint = Pool.glass, strength = 0.18f) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().padding(28.dp).align(Alignment.Center).widthIn(max = 460.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Spacer(Modifier.height(60.dp))
            TidepoolMark(Modifier.size(72.dp))
            Text("Tidepool", fontSize = 40.sp, fontWeight = FontWeight.ExtraBold, color = Pool.ink)
            Text(
                if (mfaToken == null) "Sign in with your music account" else "Enter the 6-digit code from your authenticator app, or a recovery code.",
                color = Pool.ink2, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(12.dp))
            if (mfaToken == null) {
                OutlinedTextField(server, { server = it }, label = { Text("Server address") }, singleLine = true, colors = fieldColors, shape = RoundedCornerShape(16.dp),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(username, { username = it }, label = { Text("Username") }, singleLine = true, colors = fieldColors, shape = RoundedCornerShape(16.dp),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true, colors = fieldColors, shape = RoundedCornerShape(16.dp),
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { submit() }), modifier = Modifier.fillMaxWidth())
            } else {
                OutlinedTextField(code, { code = it }, label = { Text("Code") }, singleLine = true, colors = fieldColors, shape = RoundedCornerShape(16.dp),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { submit() }), modifier = Modifier.fillMaxWidth())
            }
            error?.let { Text(it, color = Pool.coral, textAlign = TextAlign.Center, fontSize = 14.sp) }
            Button(
                onClick = { submit() }, enabled = !busy, shape = RoundedCornerShape(16.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Pool.glass, contentColor = Pool.glassInk),
                modifier = Modifier.fillMaxWidth().height(54.dp),
            ) {
                if (busy) CircularProgressIndicator(color = Pool.glassInk, modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                else Text(if (mfaToken == null) "Sign in" else "Verify", fontWeight = FontWeight.Bold, fontSize = 16.sp)
            }
            if (mfaToken != null) TextButton(onClick = { mfaToken = null; code = ""; error = null }) { Text("Back", color = Pool.ink2) }
            else Text("Use the same address you open Tidepool with in the browser, like music.example.com.", color = Pool.ink3, fontSize = 13.sp, textAlign = TextAlign.Center)
        }
    }
}
