<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Notification extends Model
{
    protected $fillable = ['user_id', 'location', 'title', 'message', 'payload', 'is_read'];
    protected $casts = ['payload' => 'array', 'is_read' => 'boolean'];

    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
