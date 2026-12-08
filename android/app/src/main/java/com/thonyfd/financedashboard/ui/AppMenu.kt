package com.thonyfd.financedashboard.ui

import android.widget.Toast
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.Widgets
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DrawerState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.NavigationDrawerItemDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DrawerDefaults
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.thonyfd.financedashboard.data.SupabaseConfig
import com.thonyfd.financedashboard.data.auth.signOutWithFallback
import com.thonyfd.financedashboard.push.PushRepository
import com.thonyfd.financedashboard.ui.theme.AppTheme
import io.github.jan.supabase.auth.auth
import kotlinx.coroutines.launch

private val GlassDrawerShape = RoundedCornerShape(topEnd = 28.dp, bottomEnd = 28.dp)

/** Menú lateral de la app: cuenta activa y cerrar sesión con confirmación. */
@Composable
fun AppMenuDrawer(drawerState: DrawerState, isOwner: Boolean, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var confirmSignOut by remember { mutableStateOf(false) }
    var showAppearance by remember { mutableStateOf(false) }
    var showWidgets by remember { mutableStateOf(false) }
    var signingOut by remember { mutableStateOf(false) }
    val email = remember { SupabaseConfig.client.auth.currentUserOrNull()?.email }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            val glass = AppTheme.glass
            ModalDrawerSheet(
                modifier = if (glass != null) Modifier.border(1.dp, glass.rim, GlassDrawerShape) else Modifier,
                drawerShape = if (glass != null) GlassDrawerShape else DrawerDefaults.shape,
                drawerContainerColor = if (glass != null) AppTheme.colors.surfaceLow.copy(alpha = 0.92f) else AppTheme.colors.surfaceLow,
                drawerContentColor = AppTheme.colors.text
            ) {
                Column(Modifier.padding(horizontal = 24.dp, vertical = 28.dp)) {
                    Text("CUENTA", color = AppTheme.colors.accent, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(6.dp))
                    Text(email ?: "Sin correo", color = AppTheme.colors.text, style = MaterialTheme.typography.titleMedium)
                }
                HorizontalDivider(color = AppTheme.colors.hairline)
                Spacer(Modifier.height(8.dp))
                NavigationDrawerItem(
                    label = { Text("Apariencia") },
                    icon = { Icon(Icons.Outlined.Palette, null) },
                    selected = false,
                    onClick = { showAppearance = true },
                    modifier = Modifier.padding(horizontal = 12.dp),
                    colors = NavigationDrawerItemDefaults.colors(
                        unselectedContainerColor = AppTheme.colors.surfaceLow,
                        unselectedTextColor = AppTheme.colors.text,
                        unselectedIconColor = AppTheme.colors.accent
                    )
                )
                NavigationDrawerItem(
                    label = { Text("Widgets") },
                    icon = { Icon(Icons.Outlined.Widgets, null) },
                    selected = false,
                    onClick = { showWidgets = true },
                    modifier = Modifier.padding(horizontal = 12.dp),
                    colors = NavigationDrawerItemDefaults.colors(
                        unselectedContainerColor = AppTheme.colors.surfaceLow,
                        unselectedTextColor = AppTheme.colors.text,
                        unselectedIconColor = AppTheme.colors.accent
                    )
                )
                PushMenuItem(isOwner = isOwner, drawerOpen = drawerState.isOpen)
                NavigationDrawerItem(
                    label = { Text("Cerrar sesión") },
                    icon = { Icon(Icons.AutoMirrored.Outlined.Logout, null) },
                    selected = false,
                    onClick = { confirmSignOut = true },
                    modifier = Modifier.padding(horizontal = 12.dp),
                    colors = NavigationDrawerItemDefaults.colors(
                        unselectedContainerColor = AppTheme.colors.surfaceLow,
                        unselectedTextColor = AppTheme.colors.text,
                        unselectedIconColor = AppTheme.colors.negative
                    )
                )
            }
        },
        content = content
    )

    if (showAppearance) AppearanceDialog(onDismiss = { showAppearance = false })

    if (showWidgets) {
        WidgetAppearanceDialog(
            isOwner = isOwner,
            onDismiss = { showWidgets = false },
            onSaved = {
                showWidgets = false
                Toast.makeText(context, "Apariencia de widgets actualizada", Toast.LENGTH_SHORT).show()
            }
        )
    }

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { if (!signingOut) confirmSignOut = false },
            containerColor = AppTheme.overlay,
            titleContentColor = AppTheme.colors.text,
            textContentColor = AppTheme.colors.textSecondary,
            icon = { Icon(Icons.AutoMirrored.Outlined.Logout, null, tint = AppTheme.colors.negative) },
            title = { Text("Cerrar sesión", fontWeight = FontWeight.Bold) },
            text = { Text("¿Seguro que quieres salir? Tendrás que entrar con Google de nuevo.") },
            confirmButton = {
                AppButton(
                    "Salir",
                    style = AppButtonStyle.Danger,
                    loading = signingOut,
                    onClick = {
                        scope.launch {
                            signingOut = true
                            // Needs the session, so it runs before sign out clears it.
                            PushRepository.disableOnSignOut(context)
                            val auth = SupabaseConfig.client.auth
                            signOutWithFallback(signOut = { auth.signOut() }, clearSession = { auth.clearSession() })
                            Toast.makeText(context, "¡Vuelve pronto!", Toast.LENGTH_SHORT).show()
                        }
                    }
                )
            },
            dismissButton = {
                AppButton("Cancelar", style = AppButtonStyle.Text, enabled = !signingOut, onClick = { confirmSignOut = false })
            }
        )
    }
}
