package com.sahil902465.finpilot

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import java.security.MessageDigest
import java.time.Instant
import java.time.ZoneId

class PaymentNotificationListener : NotificationListenerService() {
    override fun onNotificationPosted(status: StatusBarNotification) {
        val source = SUPPORTED_PACKAGES[status.packageName] ?: return
        val user = FirebaseAuth.getInstance().currentUser ?: return
        val extras = status.notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty().take(200)
        val text = listOf(
            extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
            extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
        ).filterNotNull().joinToString(" ").take(600)
        val notificationText = "$title $text".replace(WHITESPACE, " ").trim()
        if (notificationText.isBlank() || SENSITIVE_CONTENT.containsMatchIn(notificationText)) return

        val amountMatch = AMOUNT.find(notificationText) ?: return
        val amount = amountMatch.groupValues[1].replace(",", "").toDoubleOrNull() ?: return
        if (!amount.isFinite() || amount <= 0.0) return

        val received = RECEIVED.containsMatchIn(notificationText)
        val paid = PAID.containsMatchIn(notificationText)
        if (received == paid) return
        val type = if (received) "Income" else "Expense"
        val name = merchantName(notificationText, received, source)
        val category = inferCategory(name, type)
        val date = Instant.ofEpochMilli(status.postTime)
            .atZone(ZoneId.systemDefault())
            .toLocalDate()
            .toString()
        val transactionId = stableId("${status.packageName}|${status.key}|${status.postTime}|$amount|$type")
        val transactionRef = FirebaseFirestore.getInstance()
            .collection("users")
            .document(user.uid)
            .collection("phoneTransactions")
            .document(transactionId)
        val transaction = mapOf(
            "name" to name.take(100),
            "category" to category,
            "date" to date,
            "amount" to amount,
            "type" to type,
            "source" to source,
            "createdAt" to FieldValue.serverTimestamp(),
        )

        FirebaseFirestore.getInstance().runTransaction { firestoreTransaction ->
            if (firestoreTransaction.get(transactionRef).exists()) {
                false
            } else {
                firestoreTransaction.set(transactionRef, transaction)
                true
            }
        }.addOnSuccessListener {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putString(LAST_SYNC, date)
                .remove(LAST_ERROR)
                .apply()
        }.addOnFailureListener {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putString(LAST_ERROR, "Could not sync a payment notification. Check network and Firestore setup.")
                .apply()
        }
    }

    private fun merchantName(text: String, received: Boolean, appName: String): String {
        val pattern = if (received) RECEIVER_NAME else SENDER_NAME
        val match = pattern.find(text)?.groupValues?.getOrNull(1)
            ?.replace(TRAILING_DETAILS, "")
            ?.trim()
            ?.take(100)
        return match?.takeIf { it.isNotBlank() } ?: "$appName transaction"
    }

    private fun inferCategory(name: String, type: String): String {
        val value = name.lowercase()
        if (type == "Income") {
            return when {
                value.contains("salary") -> "Salary"
                value.contains("refund") || value.contains("cashback") -> "Other Income"
                else -> "Other Income"
            }
        }
        return when {
            listOf("swiggy", "zomato", "grocery", "restaurant", "food").any(value::contains) -> "Food"
            listOf("uber", "ola", "metro", "fuel", "petrol").any(value::contains) -> "Travel"
            listOf("amazon", "flipkart", "shopping").any(value::contains) -> "Shopping"
            else -> "Other"
        }
    }

    private fun stableId(value: String): String = MessageDigest.getInstance("SHA-256")
        .digest(value.toByteArray())
        .joinToString("") { byte -> "%02x".format(byte) }

    companion object {
        private const val PREFS = "finpilot_phone_status"
        private const val LAST_SYNC = "last_sync"
        private const val LAST_ERROR = "last_error"
        private val SUPPORTED_PACKAGES = mapOf(
            "com.google.android.apps.nbu.paisa.user" to "Google Pay",
            "com.phonepe.app" to "PhonePe",
        )
        private val AMOUNT = Regex("""(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)""", RegexOption.IGNORE_CASE)
        private val RECEIVED = Regex("""\b(received|credited|cashback|refund|deposited)\b""", RegexOption.IGNORE_CASE)
        private val PAID = Regex("""\b(paid|debited|sent|spent|purchased|payment)\b""", RegexOption.IGNORE_CASE)
        private val SENSITIVE_CONTENT = Regex("""\b(otp|pin|password|passcode|verification code)\b""", RegexOption.IGNORE_CASE)
        private val RECEIVER_NAME = Regex("""\b(?:received|credited)\s+(?:from|by)\s+([^,.]+)""", RegexOption.IGNORE_CASE)
        private val SENDER_NAME = Regex("""\b(?:paid|sent|transferred)\s+to\s+([^,.]+)""", RegexOption.IGNORE_CASE)
        private val TRAILING_DETAILS = Regex("""\s+(?:via|using|on|at|ref|txn|upi|with)\b.*$""", RegexOption.IGNORE_CASE)
        private val WHITESPACE = Regex("""\s+""")
    }
}
