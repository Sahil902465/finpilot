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
