<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\SubscriptionController;
use App\Http\Middleware\JwtAuthMiddleware;
use Illuminate\Support\Facades\Route;

Route::get('/health', fn () => response()->json(['status' => 'ok', 'service' => 'subscription-service']));

Route::post('/register', [AuthController::class, 'register']);
Route::post('/login', [AuthController::class, 'login']);

Route::middleware(JwtAuthMiddleware::class)->group(function () {
    Route::get('/favorites', [SubscriptionController::class, 'listFavorites']);
    Route::post('/favorites', [SubscriptionController::class, 'storeFavorite']);
    Route::patch('/favorites/{id}/toggle', [SubscriptionController::class, 'toggleSubscription']);
    Route::delete('/favorites/{id}', [SubscriptionController::class, 'deleteFavorite']);

    Route::get('/notifications', [SubscriptionController::class, 'listNotifications']);
    Route::patch('/notifications/{id}/read', [SubscriptionController::class, 'markNotificationRead']);
});
