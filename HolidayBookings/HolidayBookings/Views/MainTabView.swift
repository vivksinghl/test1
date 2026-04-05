import SwiftUI

struct MainTabView: View {
    @State private var selectedTab = 0

    var body: some View {
        TabView(selection: $selectedTab) {
            DashboardView()
                .tabItem {
                    Label("Dashboard", systemImage: "house.fill")
                }
                .tag(0)

            BookingsListView()
                .tabItem {
                    Label("Bookings", systemImage: "list.bullet.rectangle.fill")
                }
                .tag(1)

            TripsView()
                .tabItem {
                    Label("Trips", systemImage: "map.fill")
                }
                .tag(2)

            EmailScanView()
                .tabItem {
                    Label("Email", systemImage: "envelope.fill")
                }
                .tag(3)

            SettingsView()
                .tabItem {
                    Label("Settings", systemImage: "gear")
                }
                .tag(4)
        }
        .tint(.blue)
    }
}
