package com.sahil902465.finpilot

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth

class MainActivity : Activity() {
    private lateinit var container: LinearLayout
    private var messageView: TextView? = null
    private var emailField: EditText? = null
    private var passwordField: EditText? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(28), dp(24), dp(24))
            gravity = Gravity.TOP
        }
        setContentView(container)
        render()
    }

    override fun onResume() {
        super.onResume()
        if (::container.isInitialized && FirebaseApp.getApps(this).isNotEmpty()) render()
    }

    private fun render() {
        container.removeAllViews()
        messageView = null
        emailField = null
        passwordField = null
        addText("FinPilot Phone", 24f, true)
        addText(
            "Read-only import of new Google Pay and PhonePe transaction notifications. " +
                "No payments are made; UPI PINs, OTPs, and full notification text are never sent.",
            15f,
        )

        if (FirebaseApp.getApps(this).isEmpty()) {
            setMessage("Firebase setup is incomplete. Register the Android app and add google-services.json.")
            return
        }

        val auth = FirebaseAuth.getInstance()
        if (auth.currentUser == null) {
            emailField = EditText(this).apply {
                hint = "FinPilot account email"
                inputType = android.text.InputType.TYPE_CLASS_TEXT or
                    android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            }
            passwordField = EditText(this).apply {
                hint = "FinPilot account password"
                inputType = android.text.InputType.TYPE_CLASS_TEXT or
                    android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            }
            container.addView(emailField, fieldParams())
            container.addView(passwordField, fieldParams())
            addButton("Sign in to FinPilot") {
                signIn(auth)
            }
            setMessage("Sign in with the same account used on the FinPilot website.")
            return
        }

        addText("Signed in as ${auth.currentUser?.email.orEmpty()}", 15f, true)
        addText(
            "Only new notifications are imported. Existing GPay/PhonePe history is not available to this app.",
            14f,
        )
        addButton(
            if (hasNotificationAccess()) "Notification access is enabled" else "Enable notification access",
        ) {
            if (!hasNotificationAccess()) {
                startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            }
        }
        addButton("Sign out") {
            auth.signOut()
            render()
        }
        val lastSync = getSharedPreferences(PREFS, MODE_PRIVATE).getString(LAST_SYNC, null)
        val lastError = getSharedPreferences(PREFS, MODE_PRIVATE).getString(LAST_ERROR, null)
        when {
            lastError != null -> setMessage("Last sync error: $lastError")
            lastSync != null -> setMessage("Last transaction notification synced: $lastSync")
            else -> setMessage("Waiting for a new supported payment notification.")
        }
    }

    private fun signIn(auth: FirebaseAuth) {
        val email = emailField?.text?.toString()?.trim().orEmpty()
        val password = passwordField?.text?.toString().orEmpty()
        if (email.isBlank() || password.isBlank()) {
            setMessage("Enter your FinPilot email and password.")
            return
        }
        addText("Signing in…", 14f)
        auth.signInWithEmailAndPassword(email, password)
            .addOnSuccessListener { render() }
            .addOnFailureListener {
                setMessage("Sign-in failed. Check the email/password and Firebase Email/Password setup.")
            }
    }

    private fun hasNotificationAccess(): Boolean {
        val enabledListeners = Settings.Secure.getString(
            contentResolver,
            "enabled_notification_listeners",
        ).orEmpty()
        return enabledListeners.split(':').any { entry ->
            ComponentName.unflattenFromString(entry)?.packageName == packageName
        }
    }

    private fun addText(value: String, size: Float, bold: Boolean = false) {
        val view = TextView(this).apply {
            text = value
            textSize = size
            if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
            setPadding(0, dp(8), 0, dp(8))
        }
        container.addView(view, fieldParams())
    }

    private fun setMessage(value: String) {
        val view = messageView ?: TextView(this).also {
            messageView = it
            it.textSize = 14f
            container.addView(it, fieldParams())
        }
        view.text = value
    }

    private fun addButton(label: String, action: () -> Unit) {
        val button = Button(this).apply {
            text = label
            setOnClickListener { action() }
        }
        container.addView(button, fieldParams())
    }

    private fun fieldParams() = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
    )

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        private const val PREFS = "finpilot_phone_status"
        private const val LAST_SYNC = "last_sync"
        private const val LAST_ERROR = "last_error"
    }
}
