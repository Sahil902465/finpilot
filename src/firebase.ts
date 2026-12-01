import { initializeApp } from 'firebase/app'
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth'
import {
  collection,
  deleteDoc,
  doc,
  getFirestore,
  onSnapshot,
} from 'firebase/firestore'

export type AuthIdentity = {
  uid: string
  email: string
  displayName: string | null
}

export type FirebaseAuthAdapter = {
  onAuthStateChanged: (callback: (user: AuthIdentity | null) => void) => () => void
  signInWithEmailAndPassword: (email: string, password: string) => Promise<AuthIdentity>
  createUserWithEmailAndPassword: (fullName: string, email: string, password: string) => Promise<AuthIdentity>
  sendPasswordResetEmail: (email: string) => Promise<void>
  signOut: () => Promise<void>
}

export type PhoneTransaction = {
  id: string
  name: string
  category: string
  date: string
  amount: number
  type: 'Income' | 'Expense'
}

const firebaseConfig = {
  apiKey: 'AIzaSyBu57e51sbCgChJe1-fR2D6WNr3-CDQiMI',
  authDomain: 'finpilot-558c1.firebaseapp.com',
  projectId: 'finpilot-558c1',
  storageBucket: 'finpilot-558c1.firebasestorage.app',
  messagingSenderId: '348253684272',
  appId: '1:348253684272:web:476c52240d93b059d163f5',
}

const app = initializeApp(firebaseConfig)
const auth = getAuth(app)
const database = getFirestore(app)

const toIdentity = (user: {
  uid: string
  email: string | null
  displayName: string | null
}): AuthIdentity => ({
  uid: user.uid,
  email: user.email ?? '',
  displayName: user.displayName,
})

export const firebaseAuth: FirebaseAuthAdapter = {
  onAuthStateChanged(callback) {
    return onAuthStateChanged(auth, (user) => callback(user ? toIdentity(user) : null))
  },

  async signInWithEmailAndPassword(email, password) {
    const result = await signInWithEmailAndPassword(auth, email, password)
    return toIdentity(result.user)
  },

  async createUserWithEmailAndPassword(fullName, email, password) {
    const result = await createUserWithEmailAndPassword(auth, email, password)
    await updateProfile(result.user, { displayName: fullName })
    return toIdentity({ ...result.user, displayName: fullName })
  },

  async sendPasswordResetEmail(email) {
    await sendPasswordResetEmail(auth, email)
  },

  async signOut() {
    await signOut(auth)
  },
}

export function subscribeToPhoneTransactions(
  uid: string,
  onTransactions: (transactions: PhoneTransaction[]) => void,
  onError: (error: Error) => void,
): () => void {
  return onSnapshot(collection(database, 'users', uid, 'phoneTransactions'), (snapshot) => {
    try {
      const transactions = snapshot.docs.map((document) => {
        const data = document.data()
        if (
          typeof data.name !== 'string' ||
          typeof data.category !== 'string' ||
          typeof data.date !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(data.date) ||
          typeof data.amount !== 'number' ||
          !Number.isFinite(data.amount) ||
          data.amount <= 0 ||
          (data.type !== 'Income' && data.type !== 'Expense')
        ) {
          throw new Error(`Invalid phone transaction data in document ${document.id}.`)
        }
        return {
          id: `android:${document.id}`,
          name: data.name,
          category: data.category,
          date: data.date,
          amount: data.amount,
          type: data.type,
        }
      })
      onTransactions(transactions)
    } catch (error) {
      onError(error instanceof Error ? error : new Error('Unable to read phone transactions.'))
    }
  }, onError)
}

export async function deletePhoneTransaction(uid: string, transactionId: string): Promise<void> {
  if (!transactionId.startsWith('android:')) {
    throw new Error('Invalid phone transaction ID.')
  }
  await deleteDoc(doc(database, 'users', uid, 'phoneTransactions', transactionId.slice('android:'.length)))
}
