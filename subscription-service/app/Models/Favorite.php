<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Favorite extends Model
{
    protected $fillable = ['user_id', 'location', 'latitude', 'longitude', 'is_subscribed'];
    protected $casts = ['is_subscribed' => 'boolean'];

    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
