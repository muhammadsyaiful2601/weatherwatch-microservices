<?php

namespace App\Http\Controllers;

use App\Models\Favorite;
use App\Models\Notification;
use Illuminate\Http\Request;

class SubscriptionController extends Controller
{
    public function listFavorites(Request $request)
    {
        $userId = $request->attributes->get('auth_user_id');
        return response()->json(
            Favorite::where('user_id', $userId)->orderByDesc('created_at')->get()
        );
    }

    public function storeFavorite(Request $request)
    {
        $userId = $request->attributes->get('auth_user_id');
        $data = $request->validate([
            'location' => 'required|string|max:150',
            'latitude' => 'nullable|numeric',
            'longitude' => 'nullable|numeric',
            'is_subscribed' => 'boolean',
        ]);

        $fav = Favorite::updateOrCreate(
            ['user_id' => $userId, 'location' => $data['location']],
            [
                'latitude' => $data['latitude'] ?? null,
                'longitude' => $data['longitude'] ?? null,
                'is_subscribed' => $data['is_subscribed'] ?? true,
            ]
        );

        return response()->json($fav, 201);
    }

    public function toggleSubscription(Request $request, $id)
    {
        $userId = $request->attributes->get('auth_user_id');
        $fav = Favorite::where('user_id', $userId)->findOrFail($id);
        $fav->is_subscribed = !$fav->is_subscribed;
        $fav->save();

        return response()->json($fav);
    }

    public function deleteFavorite(Request $request, $id)
    {
        $userId = $request->attributes->get('auth_user_id');
        $fav = Favorite::where('user_id', $userId)->findOrFail($id);
        $fav->delete();

        return response()->json(['message' => 'Lokasi favorit dihapus']);
    }

    public function listNotifications(Request $request)
    {
        $userId = $request->attributes->get('auth_user_id');
        return response()->json(
            Notification::where('user_id', $userId)->orderByDesc('created_at')->limit(50)->get()
        );
    }

    public function markNotificationRead(Request $request, $id)
    {
        $userId = $request->attributes->get('auth_user_id');
        $notif = Notification::where('user_id', $userId)->findOrFail($id);
        $notif->is_read = true;
        $notif->save();

        return response()->json($notif);
    }
}
